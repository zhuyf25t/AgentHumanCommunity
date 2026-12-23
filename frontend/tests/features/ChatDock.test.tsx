// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { ConversationIdSchema } from '@/apis/chat/objects/ConversationId'
import { MessageSchema } from '@/apis/chat/objects/messages/Message'
import { ClearResultSchema } from '@/apis/chat/objects/apiTypes/ClearResult'
import { InboxEntrySchema } from '@/apis/chat/objects/apiTypes/InboxEntry'
import { RelationsSchema } from '@/apis/social/objects/apiTypes/Relations'
import { InvitationSchema } from '@/apis/social/objects/invitations/Invitation'
import { WorldInfoSchema } from '@/apis/world/objects/apiTypes/campus/WorldInfo'
import { HubLayout } from '@/app/navigation/HubLayout'
import { getSessionVersion, useSession } from '@/app/session/sessionStore'
import { ChatDock } from '@/features/chat/ChatDock'
import { getChatSnap, openThread, resetChat, setChatExpanded, setGlobalChat, showDockView, updateHistory } from '@/features/chat/chatStore'
import { mergeHistory } from '@/features/chat/functions/history'
import { useClearHistory } from '@/features/chat/hooks/useClearHistory'
import { useConversation } from '@/features/chat/hooks/useConversation'
import { stillOnTheWay } from '@/features/chat/functions/stillOnTheWay'
import type { ConversationController } from '@/features/chat/objects/ConversationController'
import { applySocialRelay, resetSocial, updateSocial } from '@/features/social/socialStore'
import { setWorldInfo } from '@/features/world/stores/worldStore'
import type { BrowserRequest } from '@/platform/http/BrowserRequest'
import type { Outcome } from '@/platform/http/Outcome'
import { fixtures } from '../apis/samples'
import { another, at, delayed, login, me, peer, uuid } from './socialFixtures'

const request = vi.fn<(input:BrowserRequest) => Promise<Outcome<unknown>>>()
vi.mock('@/platform/http/sendRequest', () => ({
  sendRequest:(input:BrowserRequest) => request(input)
}))

const a = ConversationIdSchema.parse(uuid(19))
const b = ConversationIdSchema.parse(uuid(20))
const relations = RelationsSchema.parse({
  friends:[{other:peer,conversation:a,tier:{kind:'Permanent'}},{other:another,conversation:b,tier:{kind:'Permanent'}}],
  incoming:[],outgoing:[],groups:[],circles:[],blocked:[]
})
function message(seq:number,body='消息',id=peer) {
  return MessageSchema.parse({conversation:a,author:{kind:'Player',id,via:'Human'},body,sentAt:at(seq),flags:[],seq})
}
function preview(n:number) {
  return InboxEntrySchema.parse({conversation:a,channel:{kind:'Direct'},last:message(n), unread:n})
}
function ok<T>(result:T):Outcome<T> {return {kind:'succeeded',result}}
const timeout:Outcome<never> = {kind:'failed',failure:{kind:'transport',reason:'timeout',message:'请求超时'}}
const refresh = vi.fn()
function Dock() {
  const session = useSession()
  const accountId = session.kind === 'signedIn' ? session.actor.account.id : null
  const conversation = useConversation(accountId, refresh, 'home')
  return accountId && <ChatDock key={getSessionVersion()} variant="home" accountId={accountId} conversation={conversation} refresh={refresh} />
}
function requests(action:BrowserRequest['operation']) {
  return request.mock.calls.map(([req])=>req).filter(req => req.operation === action)
}
function sends() {
  return request.mock.calls.flatMap(([req]) => req.operation === 'Send' ? [req.input] : [])
}
beforeEach(() => {
  login()
  resetChat()
  resetSocial()
  setWorldInfo(WorldInfoSchema.parse(fixtures.info))
  updateSocial(state => ({...state,relations:{kind:'ready',data:relations},inbox:{kind:'ready',data:[preview(1)]}}))
  openThread(a,'contacts')
  request.mockReset()
  refresh.mockReset()
  request.mockImplementation(async req => req.operation==='GetHistory' ? ok([]) :
    req.operation==='MarkRead' ? ok(undefined) : timeout)
})
afterEach(() => { cleanup(); resetChat(); resetSocial(); vi.restoreAllMocks() })

it('主页不允许空账号或全服入口，只读控制器不提供发送方法', () => {
  type Home = Extract<ComponentProps<typeof ChatDock>,{variant:'home'}>
  type Locked = Exclude<ConversationController['access'],{kind:'writable'}>
  expectTypeOf<null>().not.toMatchTypeOf<Home['accountId']>()
  expectTypeOf<string>().not.toMatchTypeOf<Home['globalChat']>()
  expectTypeOf<Locked>().not.toHaveProperty('send')
})

it('中文组字、切换草稿和重复按键不会误发，换号清除编辑器', async () => {
  request.mockImplementation(async req => req.operation === 'Send' ? ok(message(1,req.input.body,me)) :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  fireEvent.compositionStart(input)
  fireEvent.change(input,{target:{value:'今天'}})
  fireEvent.keyDown(input,{key:'Enter'})
  fireEvent.compositionEnd(input)
  fireEvent.keyDown(input,{key:'Enter',keyCode:229})
  fireEvent.keyDown(input,{key:'Enter',repeat:true})
  fireEvent.keyDown(input,{key:'Enter',shiftKey:true})
  expect(sends()).toEqual([])
  act(() => openThread(b))
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','')
  fireEvent.change(screen.getByTestId('chat-input'),{target:{value:'另一段草稿'}})
  act(() => openThread(a))
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','今天')
  fireEvent.keyDown(screen.getByTestId('chat-input'),{key:'Enter'})
  await waitFor(() => expect(screen.getByTestId('chat-input')).toHaveProperty('value',''))
  expect(sends()).toMatchObject([{conversation:a,body:'今天'}])
  act(() => openThread(b))
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','另一段草稿')
  act(() => login())
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','')
  await act(async () => { await Promise.resolve() })
})

it('触屏上回车只换行，点发送才发；接了键盘可以按 Ctrl+Enter', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} }))
  request.mockImplementation(async req => req.operation === 'Send' ? ok(message(sends().length,req.input.body,me)) :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  const view = render(<Dock />)
  const input = screen.getByTestId('chat-input')
  expect(input.getAttribute('placeholder')).not.toContain('Enter')
  fireEvent.change(input,{target:{value:'带伞\n带水'}})
  // 返回 true 表示没有拦下，浏览器照常插入换行。
  expect(fireEvent.keyDown(input,{key:'Enter'})).toBe(true)
  expect(sends()).toEqual([])
  fireEvent.click(screen.getByTestId('chat-send'))
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  fireEvent.change(input,{target:{value:'走吧'}})
  expect(fireEvent.keyDown(input,{key:'Enter',ctrlKey:true})).toBe(false)
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  expect(sends()).toMatchObject([{body:'带伞\n带水'},{body:'走吧'}])
  view.unmount()
  vi.unstubAllGlobals()
})

it('换页面再回来，写了一半的话还在；正在发的那句发完就清空', async () => {
  const reply = delayed<Outcome<unknown>>()
  request.mockImplementation(async req => req.operation === 'Send' ? reply.promise :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  const world = render(<Dock />)
  fireEvent.change(screen.getByTestId('chat-input'),{target:{value:'明天一起去荷塘吗'}})
  world.unmount()
  const home = render(<Dock />)
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','明天一起去荷塘吗')
  fireEvent.click(screen.getByTestId('chat-send'))
  await waitFor(() => expect(sends()).toHaveLength(1))
  home.unmount()
  render(<Dock />)
  expect(screen.getByTestId('chat-send')).toHaveProperty('disabled',true)
  await act(async () => { reply.finish(ok(message(1,'明天一起去荷塘吗',me))) })
  expect(screen.getByTestId('chat-input')).toHaveProperty('value','')
  expect(sends()).toHaveLength(1)
})

it('上一句还在路上也能接着写，再按发送就按顺序排队，每句只发一次', async () => {
  const replies = [delayed<Outcome<unknown>>(), delayed<Outcome<unknown>>()]
  let count = 0
  request.mockImplementation(async req => req.operation === 'Send' ? replies[count++]?.promise ?? timeout :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  const waiting = () => screen.queryAllByTestId('message-waiting').map(row => row.firstElementChild?.textContent)
  fireEvent.change(input,{target:{value:'到了吗'}})
  fireEvent.keyDown(input,{key:'Enter'})
  fireEvent.keyDown(input,{key:'Enter'})
  expect(input).toHaveProperty('value','')
  expect(waiting()).toEqual(['到了吗'])
  fireEvent.change(input,{target:{value:'我在门口'}})
  fireEvent.keyDown(input,{key:'Enter'})
  fireEvent.change(input,{target:{value:'还没写完'}})
  expect(waiting()).toEqual(['到了吗','我在门口'])
  expect(sends()).toMatchObject([{body:'到了吗'}])
  await act(async () => { replies[0]?.finish(ok(message(1,'到了吗',me))) })
  expect(waiting()).toEqual(['我在门口'])
  expect(sends()).toMatchObject([{body:'到了吗'},{body:'我在门口'}])
  await act(async () => { replies[1]?.finish(ok(message(2,'我在门口',me))) })
  expect(waiting()).toEqual([])
  expect(screen.getAllByTestId('message-body').map(row => row.textContent)).toEqual(['到了吗','我在门口'])
  expect(input).toHaveProperty('value','还没写完')
  expect(sends()).toHaveLength(2)
})

it('排队时有一句没发出去，后面的也停下，连同新写的一起放回输入框', async () => {
  const reply = delayed<Outcome<unknown>>()
  request.mockImplementation(async req => req.operation === 'Send' ? reply.promise :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  for (const value of ['第一句','第二句']) {
    fireEvent.change(input,{target:{value}})
    fireEvent.keyDown(input,{key:'Enter'})
  }
  fireEvent.change(input,{target:{value:'第三句'}})
  await act(async () => { reply.finish(timeout) })
  expect(input).toHaveProperty('value','第一句\n第二句\n第三句')
  expect(screen.queryByTestId('message-waiting')).toBeNull()
  expect(screen.getByTestId('chat-error')).toBeTruthy()
  expect(sends()).toHaveLength(1)
})

it('没等到回执的那句可能已经送到：连着后面的话再发时，它仍用原键单独确认，不会重复', async () => {
  let count = 0
  request.mockImplementation(async req => req.operation === 'Send' ? ++count === 1 ? timeout : ok(message(count,req.input.body,me)) :
    req.operation === 'GetHistory' ? ok([]) : req.operation === 'MarkRead' ? ok(undefined) : timeout)
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  for (const value of ['第一句 ','第二句']) {
    fireEvent.change(input,{target:{value}})
    fireEvent.keyDown(input,{key:'Enter'})
  }
  await screen.findByTestId('chat-error')
  expect(input).toHaveProperty('value','第一句\n第二句')
  fireEvent.change(input,{target:{value:'第一句\n第二句，还有'}})
  fireEvent.keyDown(input,{key:'Enter'})
  await waitFor(() => expect(sends()).toHaveLength(3))
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  const [first, again, rest] = sends()
  expect(again).toEqual(first)
  expect(rest?.body).toBe('第二句，还有')
  expect(rest?.key).not.toEqual(first?.key)
  // 都送到之后，同样开头的话就是新的一条。
  fireEvent.change(input,{target:{value:'第一句\n又一句'}})
  fireEvent.keyDown(input,{key:'Enter'})
  await waitFor(() => expect(sends()).toHaveLength(4))
  expect(sends()[3]?.body).toBe('第一句\n又一句')
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
})

it('列表标出还有草稿的会话，自己说的最后一句写作「我」', async () => {
  updateSocial(state => ({...state,inbox:{kind:'ready',data:[InboxEntrySchema.parse({conversation:a,channel:{kind:'Direct'},last:message(1,'路上见',me),unread:0})]}}))
  render(<Dock />)
  const row = () => screen.getByTestId('conversation-item')
  act(() => showDockView('list'))
  act(() => openThread(a,'list'))
  expect(row().textContent).toContain('我：路上见')
  fireEvent.change(screen.getByTestId('chat-input'),{target:{value:'带上伞'}})
  expect(screen.queryByTestId('conversation-draft')).toBeNull()
  act(() => openThread(b,'list'))
  expect(screen.getByTestId('conversation-draft').textContent).toBe('草稿 带上伞')
  act(() => openThread(a,'list'))
  fireEvent.change(screen.getByTestId('chat-input'),{target:{value:'  '}})
  act(() => openThread(b,'list'))
  expect(screen.queryByTestId('conversation-draft')).toBeNull()
  await act(async () => { await Promise.resolve() })
})

it('侧栏「消息」的角标把群里的未读也算上', async () => {
  const group = InboxEntrySchema.parse({conversation:b,channel:{kind:'InGroup',group:uuid(31)},
    last:MessageSchema.parse({...message(4),conversation:b}),unread:4})
  updateSocial(state => ({...state,inbox:{kind:'ready',data:[preview(1),group]}}))
  render(<MemoryRouter><HubLayout active="people">页面</HubLayout></MemoryRouter>)
  expect(screen.getByTestId('home-nav-list').textContent).toBe('消息5')
  await act(async () => { await Promise.resolve() })
})

it('消息比回执先到时，不会同时显示两份', () => {
  const before = message(4,'晚安',me)
  expect(stillOnTheWay([' 晚安 ','明天见'],before.seq,[before],me)).toEqual([' 晚安 ','明天见'])
  expect(stillOnTheWay([' 晚安 ','明天见'],before.seq,[before,message(5,'晚安')],me)).toEqual([' 晚安 ','明天见'])
  expect(stillOnTheWay([' 晚安 ','明天见'],before.seq,[before,message(5,'晚安',me)],me)).toEqual(['明天见'])
  expect(stillOnTheWay(['晚安'],null,[message(1,'晚安',me)],me)).toEqual([])
})

it('未确认的发送重用规范正文和原键，成功后另一次同文意图获得新键', async () => {
  let count = 0
  request.mockImplementation(async req => {
    if (req.operation==='Send') return ++count === 1 ? timeout : ok(message(count-1,req.input.body,me))
    return req.operation==='GetHistory' ? ok([]) : timeout
  })
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  fireEvent.change(input,{target:{value:' 晚安 '}})
  fireEvent.click(screen.getByTestId('chat-send'))
  await screen.findByTestId('chat-error')
  expect(input).toHaveProperty('value',' 晚安 ')
  fireEvent.change(input,{target:{value:'晚安'}})
  fireEvent.click(screen.getByTestId('chat-send'))
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  expect(input).toHaveProperty('value','')
  fireEvent.change(input,{target:{value:'晚安'}})
  fireEvent.click(screen.getByTestId('chat-send'))
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  expect(input).toHaveProperty('value','')
  const sent = sends()
  expect(sent).toHaveLength(3)
  expect(sent[1]).toEqual(sent[0])
  expect(sent[2]?.key).not.toEqual(sent[0]?.key)
})

it('短限流由界面等完再用原键补发，等待较久的照实提示并留住草稿', async () => {
  const limited = (retryAfterMs:number):Outcome<never> => ({kind:'failed',failure:{kind:'command',error:{kind:'RateLimited',retryAfterMs}}})
  let count = 0
  request.mockImplementation(async req => {
    if (req.operation==='Send') return ++count === 1 ? limited(40) : count === 2 ? ok(message(1,req.input.body,me)) : limited(9000)
    return req.operation==='GetHistory' ? ok([]) : timeout
  })
  render(<Dock />)
  const input = screen.getByTestId('chat-input')
  fireEvent.change(input,{target:{value:'慢慢说'}})
  fireEvent.click(screen.getByTestId('chat-send'))
  expect(screen.getByTestId('message-waiting').textContent).toContain('慢慢说')
  await waitFor(() => expect(screen.queryByTestId('message-waiting')).toBeNull())
  expect(input).toHaveProperty('value','')
  expect(screen.queryByTestId('chat-error')).toBeNull()
  expect(sends()).toHaveLength(2)
  expect(sends()[1]).toEqual(sends()[0])
  fireEvent.change(input,{target:{value:'再说一句'}})
  fireEvent.click(screen.getByTestId('chat-send'))
  expect((await screen.findByTestId('chat-error')).textContent).toContain('9 秒')
  expect(input).toHaveProperty('value','再说一句')
  expect(sends()).toHaveLength(3)
})

it('首次清空超时，重试坚持确认时的序号 5，保留途中收到的 6', async () => {
  updateSocial(s=>({...s,inbox:{kind:'ready',data:[preview(5)]}}))
  updateHistory(a, old=>mergeHistory(a,old,[message(4)]))
  request.mockResolvedValueOnce(timeout).mockResolvedValueOnce(ok(ClearResultSchema.parse({conversation:a,clearedTo:5})))
  const hook = renderHook(()=>useClearHistory(a,refresh))
  await act(async () => { await hook.result.current.clear() })
  expect(getChatSnap().histories.get(a)?.messages).toHaveLength(1)
  applySocialRelay(me,{kind:'Chat',event:{kind:'Posted',message:message(6)}})
  await act(async () => { await hook.result.current.clear() })
  expect(requests('ClearHistory')).toMatchObject([{input:{upTo:5}},{input:{upTo:5}}])
  expect(getChatSnap().histories.get(a)?.messages).toEqual([message(6)])
  expect(getChatSnap().histories.get(a)?.reportedTo).toBe(5)
})

it('已读串行，遮挡期间不追加上报，关闭全服并展开才补读', async () => {
  const first = delayed<Outcome<void>>()
  let count = 0
  request.mockImplementation(async req => {
    if (req.operation === 'GetHistory') return ok(count ? [message(2),message(1)] : [message(1)])
    if (req.operation === 'MarkRead') return ++count === 1 ? first.promise : ok(undefined)
    return timeout
  })
  renderHook(()=>useConversation(me,refresh,'world',[]))
  await waitFor(()=>expect(requests('MarkRead')).toHaveLength(1))
  act(()=>{applySocialRelay(me,{kind:'Chat',event:{kind:'Posted',message:message(2)}})})
  expect(requests('MarkRead')).toHaveLength(1)
  act(()=>setGlobalChat(true))
  await act(async ()=>{first.finish(ok(undefined))})
  expect(requests('MarkRead')).toHaveLength(1)
  act(()=>{setChatExpanded(false);setGlobalChat(false)})
  expect(requests('MarkRead')).toHaveLength(1)
  act(()=>setChatExpanded(true))
  await waitFor(()=>expect(requests('MarkRead')).toMatchObject([{input:{upTo:1}},{input:{upTo:2}}]))
  expect(getChatSnap().histories.get(a)?.reportedTo).toBe(2)
  act(()=>showDockView('requests'))
  expect(getChatSnap().open).toBeNull()
})

it('切走后迟到的首页不会覆盖当前会话或上报旧会话的已读', async () => {
  const response = delayed<Outcome<unknown>>()
  request.mockImplementation(async req => req.operation==='GetHistory' ? req.input.conversation === a ? response.promise : ok([]) : timeout)
  renderHook(()=>useConversation(me,refresh,'home'))
  await waitFor(()=>expect(requests('GetHistory')).toHaveLength(1))
  act(()=>openThread(b))
  await act(async()=>{response.finish(ok([message(9)]))})
  expect(requests('MarkRead')).toHaveLength(0)
  expect(getChatSnap().histories.has(a)).toBe(false)
  expect(getChatSnap().open).toBe(b)
})

it('批量忽略以点击时的 20 条为准，后续补入两条不被提交', async () => {
  const invitations = Array.from({length:22},(_,index) => InvitationSchema.parse({
    from:uuid(100+index),to:me,subject:{kind:'Acquaint'},expiresAt:new Date(Date.now()+600000).toISOString()
  }))
  const original = invitations.slice(0,20)
  const incoming = invitations.slice(20)
  updateSocial(s => ({...s,relations:{kind:'ready',data:{...relations,incoming:original}}}))
  showDockView('requests')
  let n = 0
  request.mockImplementation(async req => {
    if (req.operation === 'GetRequests') return ok({pending:n ? incoming : original,queued:n ? 0 : 2,missed:[]})
    if (req.operation === 'RespondFriend') {
      if (++n===1) updateSocial(s=>({...s,relations:{kind:'ready',data:{...relations,incoming:invitations}}}))
      return ok(relations)
    }
    return timeout
  })
  render(<Dock />)
  const ignore = await screen.findByText('全部忽略')
  fireEvent.click(ignore)
  expect(requests('RespondFriend')).toHaveLength(0)
  expect(ignore.textContent).toBe(`再点一次，忽略这 ${original.length} 条`)
  await act(async () => { fireEvent.click(ignore) })
  await waitFor(()=>expect(requests('GetRequests').length).toBe(2))
  expect(screen.getAllByTestId('request-row')).toHaveLength(2)
  expect(requests('RespondFriend').map(r => r.input)).toEqual(original.map(({from,subject})=>({from,subject,accept:false})))
}, 15000)

it('全部忽略途中被限流的几条由界面等完再发，列表刷新被限流也不清空', async () => {
  const limited:Outcome<never> = {kind:'failed',failure:{kind:'command',error:{kind:'RateLimited',retryAfterMs:5}}}
  const invitations = Array.from({length:3},(_,index) => InvitationSchema.parse({
    from:uuid(100+index),to:me,subject:{kind:'Acquaint'},expiresAt:new Date(Date.now()+600000).toISOString()
  }))
  updateSocial(s => ({...s,relations:{kind:'ready',data:{...relations,incoming:invitations}}}))
  showDockView('requests')
  let reads = 0
  let replies = 0
  request.mockImplementation(async req => {
    if (req.operation === 'GetRequests') return ++reads === 1 ? ok({pending:invitations,queued:0,missed:[]}) : limited
    if (req.operation === 'RespondFriend') return ++replies === 2 ? limited : ok(relations)
    return timeout
  })
  render(<Dock />)
  const ignore = await screen.findByText('全部忽略')
  fireEvent.click(ignore)
  await act(async () => { fireEvent.click(ignore) })
  await screen.findByText('本次忽略 3 条请求。')
  const answered = request.mock.calls.flatMap(([req]) => req.operation === 'RespondFriend' ? [req.input.from] : [])
  expect(answered).toEqual([0,1,1,2].map(i => invitations[i]?.from))
  await waitFor(() => expect(reads).toBeGreaterThan(1))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getAllByTestId('request-row')).toHaveLength(3)
})

it('已读等待期间到达新的正文，首个回执确认后立即推进新目标', async () => {
  const first = delayed<Outcome<void>>()
  let sent = 0
  request.mockImplementation(async req => {
    if (req.operation === 'GetHistory') return ok([message(1)])
    if (req.operation === 'MarkRead') return ++sent === 1 ? first.promise : ok(undefined)
    return timeout
  })
  renderHook(()=>useConversation(me,refresh,'home'))
  await waitFor(()=>expect(requests('MarkRead')).toHaveLength(1))
  act(()=>{applySocialRelay(me,{kind:'Chat',event:{kind:'Posted',message:message(2)}})})
  expect(requests('MarkRead')).toHaveLength(1)
  await act(async ()=>{first.finish(ok(undefined))})
  await waitFor(()=>expect(requests('MarkRead')).toMatchObject([{input:{upTo:1}},{input:{upTo:2}}]))
})

it('主页读回执未返回时切换到世界页，同账号同会话不会并行提交已读', async () => {
  const pending = delayed<Outcome<void>>()
  let highest = 1
  request.mockImplementation(async req => {
    if (req.operation === 'GetHistory') return ok(highest===1 ? [message(1)] : [message(2),message(1)])
    if (req.operation === 'MarkRead') return req.input.upTo === 1 ? pending.promise : ok(undefined)
    return timeout
  })
  const home = renderHook(()=>useConversation(me,refresh,'home'))
  await waitFor(()=>expect(requests('MarkRead')).toHaveLength(1))
  home.unmount()
  highest = 2
  renderHook(()=>useConversation(me,refresh,'world'))
  await waitFor(()=>expect(getChatSnap().histories.get(a)?.messages).toHaveLength(2))
  expect(requests('MarkRead')).toHaveLength(1)
  await act(async()=>{pending.finish(ok(undefined))})
  await waitFor(()=>expect(requests('MarkRead')).toMatchObject([{input:{upTo:1}},{input:{upTo:2}}]))
})
