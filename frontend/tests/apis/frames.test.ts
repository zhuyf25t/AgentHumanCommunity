import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod/v3'
import { ClientFrameSchema, type ClientFrame } from '../../src/apis/realtime/objects/apiTypes/ClientFrame'
import { ServerFrameSchema, type ServerFrame } from '../../src/apis/realtime/objects/apiTypes/ServerFrame'
import { decodeFrame, openWorldSocket } from '../../src/apis/realtime/openWorldSocket'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import { ActorSchema } from '../../src/apis/identity/objects/Actor'
import { verifySession } from '../../src/app/session/useLoadSession'
import { getSessionSnap, getSessionVersion, setSession } from '../../src/app/session/sessionStore'
import { MessageSchema } from '../../src/apis/chat/objects/messages/Message'
import { ConversationIdSchema } from '../../src/apis/chat/objects/ConversationId'
import { emptyHistory, mergeHistory } from '../../src/features/chat/functions/history'
import { bindLiveWorld, getLiveWorldSnap, resetLiveWorld, senderFor } from '../../src/features/world/stores/liveWorldStore'
import { getMpLedgerSnap } from '../../src/features/world/stores/mpStore'
import { replayPending } from '../../src/pages/WorldPage/functions/control/pilot'
import { fixtures } from './samples'

// 反例中故意包括超出安全整数的数字，因此逐帧验证，不对整份文件使用网络解码器。
const file: unknown = JSON.parse(readFileSync(
  new URL('../../../contract/test-vectors/ws-frames.json',import.meta.url),'utf8'))
const vectors = z.object({
  client:z.array(z.unknown()).nonempty(), server:z.array(z.unknown()).nonempty(),
  invalid:z.array(z.unknown()).nonempty()
}).strict().parse(file)
const accountId = AccountIdSchema.parse(fixtures.a)
const presence = { ...fixtures.presence, delegation:'Human', worldPages:1, scene:fixtures.scene }
const gate = { presence, blockers:['AgentOffline','HumanControl'] }
const welcome = { kind:'Welcome', info:fixtures.info, gate, role:'Pilot', lease:fixtures.c }
const status = { kind:'Status', revision:fixtures.revision, self:fixtures.self }

it('实时帧契约按方向逐项解码，拒绝额外授权、错误方向和非法步号', () => {
  for (const raw of vectors.client) {
    const frame: ClientFrame = ClientFrameSchema.parse(raw)
    expect(frame).toEqual(raw)
    expect(decodeFrame(JSON.stringify(raw))).toBeNull()
  }
  for (const raw of vectors.server) {
    const frame: ServerFrame = ServerFrameSchema.parse(raw)
    expect(decodeFrame(JSON.stringify(raw))).toEqual(frame)
    expect(ClientFrameSchema.safeParse(raw).success).toBe(false)
  }
  for (const raw of vectors.invalid) {
    expect(ClientFrameSchema.safeParse(raw).success).toBe(false)
    expect(decodeFrame(JSON.stringify(raw))).toBeNull()
  }
  for (const input of [{direction:'E'},{seq:7,direction:'NE'},{seq:7,direction:'E',x:1},
    {seq:7,direction:'E',accountId}, ...[0,-1,2.2,2**53].map(seq => ({seq,direction:'E'}))]) {
    expect(ClientFrameSchema.safeParse({kind:'Walk',revision:fixtures.revision,input}).success).toBe(false)
  }
})

it('走与停共享步序。未结算的 Status 保留预测，急停结算后不重发', () => {
  const walk = ClientFrameSchema.parse(vectors.client[0])
  const stop = ClientFrameSchema.parse(vectors.client[1])
  const queued = ServerFrameSchema.parse(vectors.server[2])
  const resolved = ServerFrameSchema.parse(vectors.server[3])
  if (walk.kind !== 'Walk' || stop.kind !== 'StopWalk' ||
      queued.kind !== 'Status' || resolved.kind !== 'Status') throw new Error('契约缺少行走结算序列')
  const pending = [{input:walk.input, sentAtMs:100}]
  const tile = queued.self.avatar.tile
  const prediction = replayPending(tile,queued.resolvedThrough ?? null,pending,null,()=>true)
  expect(prediction.remaining).toEqual(pending)
  expect(prediction.to.x).toBe(tile.x+1)
  expect(replayPending(tile,null,pending,stop.seq,()=>true).to).toEqual(tile)
  const final = replayPending(tile,resolved.resolvedThrough ?? null,pending,stop.seq,()=>true)
  expect(final).toMatchObject({remaining:[],stopSeq:null,to:tile})
  expect(resolved.resolvedThrough).toBe(8)
  expect(resolved.self).toEqual(queued.self)
})

it('发送回执、事件与历史按会话内序号去重', () => {
  const message = MessageSchema.parse(fixtures.message)
  const relay = ServerFrameSchema.parse({
    kind:'Relay', event:{kind:'Chat',event:{kind:'Posted',message}}
  })
  if (relay.kind !== 'Relay' || relay.event.kind !== 'Chat' ||
      relay.event.event.kind !== 'Posted') throw new Error('消息事件错误')
  const response = MessageSchema.parse(JSON.parse(JSON.stringify(message)))
  const posted = relay.event.event.message
  const history = MessageSchema.parse(message)
  const other = { ...message, conversation: ConversationIdSchema.parse(fixtures.c) }
  for (const order of [[response,posted,history],[history,response,posted],[posted,history,response]]) {
    const merged = order.reduce((old,row) => mergeHistory(message.conversation,old,[row,other]),emptyHistory())
    expect(merged.messages).toEqual([message])
    expect(mergeHistory(other.conversation,emptyHistory(),[...order,other]).messages).toEqual([other])
  }
})

class TestSocket {
  static readonly OPEN = 1
  static readonly sockets: TestSocket[] = []
  static current(): TestSocket {
    const socket = TestSocket.sockets.at(-1)
    if (!socket) throw new Error('缺少握手连接')
    return socket
  }
  readyState = TestSocket.OPEN
  readonly sent: ClientFrame[] = []
  onmessage: ((event:{data:unknown}) => void) | null = null
  onclose: ((event:{code:number}) => void) | null = null
  constructor(readonly url: URL) { TestSocket.sockets.push(this) }
  send(text:string) { this.sent.push(ClientFrameSchema.parse(JSON.parse(text))) }
  emit(frame:unknown) { this.onmessage?.({data:JSON.stringify(frame)}) }
  close(code = 1000) {
    this.readyState = 3
    this.onclose?.({code})
  }
}

function installBrowser() {
  vi.stubGlobal('WebSocket',TestSocket)
  vi.stubGlobal('location',new URL('https://example.test'))
  vi.stubGlobal('document',Object.assign(new EventTarget(),{visibilityState:'visible'}))
  vi.useFakeTimers()
}

afterEach(() => {
  resetLiveWorld()
  TestSocket.sockets.length = 0
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('主页只有观察权限，首帧错误停止重连', async () => {
  installBrowser()
  const onState = vi.fn()
  const home = openWorldSocket({view:'home',beforeRetry:async()=>true,onFrame:vi.fn(),onState})
  const socket = TestSocket.current()
  expect(socket.url.href).toBe('wss://example.test/ws?view=home')
  expect('send' in home).toBe(false)
  socket.emit(status)
  expect(onState).toHaveBeenLastCalledWith({kind:'stopped',reason:'protocol'})
  await vi.advanceTimersByTimeAsync(60_000)
  expect(TestSocket.sockets).toHaveLength(1)
  home.close()
})

it('快照和授权引用不能篡改，过期步号、场景和旧连接不能越权', async () => {
  installBrowser()
  const beforeRetry = vi.fn(async()=>true)
  const close = bindLiveWorld({accountId,session:1,view:'world',beforeRetry})
  const socket = TestSocket.current()
  const delayed = socket.onmessage
  socket.emit(welcome)
  socket.emit(status)
  const original = getLiveWorldSnap()
  if (!original.gate || !original.self) throw new Error('本人状态未建立')
  expect(Reflect.set(original.gate.presence,'revision','d'.repeat(32))).toBe(false)
  expect(Reflect.set(original.self.avatar,'controller',{kind:'Agent',hp:0})).toBe(false)
  expect(Reflect.set(original.self.avatar.tile,'x',0)).toBe(false)
  expect(Reflect.set(original.connection,'role','Occupied')).toBe(false)
  const sender = senderFor(original.connection)
  if (sender.kind !== 'pilot') throw new Error('主控握手失败')
  expect(sender.walk('E')).toBe(1)
  socket.emit({...status,resolvedThrough:999})
  expect(getLiveWorldSnap()).toBe(original)
  const avatars = [fixtures.b,fixtures.c].map(id=>({...fixtures.avatar,accountId:id}))
  socket.emit({kind:'Roster',revision:fixtures.revision,avatars})
  const previous = getLiveWorldSnap().others
  expect(previous.size).toBe(2)
  expect('set' in previous).toBe(false)
  previous.forEach((avatar,_,map) => {
    expect('clear' in map).toBe(false)
    expect(Reflect.set(avatar,'facing','W')).toBe(false)
  })
  socket.emit({kind:'Roster',revision:'d'.repeat(32),avatars:[]})
  expect(getLiveWorldSnap().others).toBe(previous)
  socket.emit({kind:'Roster',revision:fixtures.revision,avatars:[]})
  expect(getLiveWorldSnap().others.size).toBe(0)
  socket.emit({kind:'GateChanged',gate:{...gate,presence:{...presence,scene:'newroom'}}})
  expect(getLiveWorldSnap().lease).toBeNull()
  expect(getMpLedgerSnap()).toBeNull()
  expect(sender.stop()).toBeNull()
  await vi.advanceTimersByTimeAsync(1000)
  expect(beforeRetry).toHaveBeenCalledTimes(1)
  const fresh = TestSocket.current()
  expect(fresh).not.toBe(socket)
  fresh.emit({...welcome,lease:fixtures.b})
  fresh.emit(status)
  delayed?.({data:'{"kind":"RoleChanged","role":"Occupied"}'})
  expect(getLiveWorldSnap().lease).toBe(fixtures.b)
  const current = senderFor(getLiveWorldSnap().connection)
  if (current.kind !== 'pilot') throw new Error('重连授权错误')
  expect(current.stop()).toBe(1)
  expect(sender.walk('W')).toBeNull()
  fresh.emit({kind:'RoleChanged',role:'Occupied'})
  const occupied = senderFor(getLiveWorldSnap().connection)
  if (occupied.kind !== 'occupied') throw new Error('接管状态错误')
  expect(current.stop()).toBeNull()
  expect(occupied.takeOver()).toBe(true)
  expect(fresh.sent.map(frame=>frame.kind)).toEqual(['StopWalk','TakeOver'])
  fresh.close(1006)
  close()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(TestSocket.sockets).toHaveLength(2)
})

it.each([200,401])('1008 清空租约，复核会话，结果 %i 不恢复旧授权', async statusCode => {
  installBrowser()
  const actor = ActorSchema.parse({account:fixtures.account,via:'Human'})
  setSession({kind:'signedIn',actor:{...actor,via:'Human'}})
  const session = getSessionVersion()
  const verify = vi.fn(async () => statusCode === 200
    ? Response.json(actor)
    : Response.json({kind:'Unauthenticated'},{status:401}))
  vi.stubGlobal('fetch',verify)
  const onPolicy = vi.fn(verifySession)
  bindLiveWorld({accountId,view:'world',session,beforeRetry:async()=>true,onPolicy})
  const socket = TestSocket.current()
  socket.emit(welcome)
  socket.close(1008)
  expect(onPolicy).toHaveBeenCalledTimes(1)
  await onPolicy.mock.results[0]?.value
  expect(verify).toHaveBeenCalledTimes(1)
  expect(getSessionSnap().kind).toBe(statusCode === 200 ? 'signedIn' : 'anonymous')
  expect(getLiveWorldSnap().lease).toBeNull()
  expect(getLiveWorldSnap().connection).toEqual({kind:'stopped',reason:'policy'})
  await vi.advanceTimersByTimeAsync(60_000)
  expect(TestSocket.sockets).toHaveLength(1)
})
