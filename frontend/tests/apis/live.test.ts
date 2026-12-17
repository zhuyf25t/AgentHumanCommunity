import { it } from 'vitest'
import { TileSchema } from '../../src/apis/world/objects/Tile'
import assert from 'node:assert/strict'
import {applyServerFrame, disconnected} from '../../src/features/world/functions/applyServerFrame'
import {decodeFrame, openWorldSocket} from '../../src/apis/realtime/openWorldSocket'
import {delegationFailure, gateLines, worldControl} from '../../src/pages/WorldPage/functions/control/worldControl'
import {bindLiveWorld, getLiveWorldSnap, senderFor, invalidatePilot} from '../../src/features/world/stores/liveWorldStore'
import {finishTravel, selectTravel, travelBusy, travelLease} from '../../src/pages/WorldPage/hooks/travel/useTravel'
import type {TravelState} from '../../src/pages/WorldPage/objects/TravelState'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import { PilotLeaseIdSchema } from '../../src/apis/realtime/objects/PilotLeaseId'
import { type ClientFrame } from '../../src/apis/realtime/objects/apiTypes/ClientFrame'
import { type ServerFrame } from '../../src/apis/realtime/objects/apiTypes/ServerFrame'
import { WorldRevisionSchema } from '../../src/apis/world/objects/WorldRevision'
import { WorldInfoSchema } from '../../src/apis/world/objects/apiTypes/campus/WorldInfo'
import { AvatarViewSchema } from '../../src/apis/world/objects/avatars/AvatarView'
import { SelfStatusSchema } from '../../src/apis/world/objects/avatars/SelfStatus'
import { SceneIdSchema } from '../../src/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '../../src/apis/world/objects/campus/ZoneId'
import { AgentGateSchema } from '../../src/apis/world/objects/control/AgentGate'
import { WalkSeqSchema } from '../../src/apis/world/objects/movement/WalkSeq'

it('握手、换场、接管、换号和旧发送器失效', () => {
  const accountId = AccountIdSchema.parse('f799bc19-d5d4-4326-8df6-282ede6993dd')
  const other = AccountIdSchema.parse('3bf65da6-8279-4252-b697-26e30c7f48b9')
  const lease = PilotLeaseIdSchema.parse('3e4d596e-661d-45e6-ac8c-70eb83326cea')
  const nextLease = PilotLeaseIdSchema.parse('7bbb9353-05ca-4d0d-9614-e140b8de398c')
  const revision = WorldRevisionSchema.parse('c'.repeat(32))
  const revision2 = WorldRevisionSchema.parse('d'.repeat(32))
  const scene = SceneIdSchema.parse('garden')
  const gate = AgentGateSchema.parse({
    presence:{delegation:'Human',scene,revision,worldPages:1},
    blockers:['AgentOffline','HumanControl']
  })
  const info = WorldInfoSchema.parse({
    release:'rel-'+'e'.repeat(64), maps:[],
    rules:{
      entryCost:20,mpMax:100,mpRegenPerSec:4,mpPerTileWalked:0.5,
      teleportBaseCost:20,teleportCostPerTile:0.1,teleportMaxCost:60,circleCreateCost:15,
      acquaintCost:8,messageCost:1,repelCost:10,hpMax:100,hpRegenPerMin:6,repelDamage:25,
      knockoutCooldownSec:300,visionRadius:10,interactRadius:4,repelRadius:3,circleRadius:4,
      walkSpeedTilesPerSec:4,moveMaxSteps:40,inviteTtlSec:600,missedKeepDays:7,pendingRequestCap:20,
      formingSec:90,settleQuorum:3,scatterGraceSec:30,settledIdleExpireHours:72,
      tempFriendTtlHours:24,wsPingSec:20,connectionTimeoutSec:45,presenceGraceSec:90,
      agentTimeoutSec:60,observeMaxWaitSec:25,promoteMinMessagesEach:3
    }
  })
  const welcome: ServerFrame = {kind:'Welcome',gate,info,role:'Pilot',lease}
  const avatar = AvatarViewSchema.parse({accountId,scene,tile:{x:3,y:5},controller:{kind:'Human'},facing:'E'})
  const self = SelfStatusSchema.parse({avatar,mp:52})
  const status: ServerFrame = {kind:'Status',self,revision}
  const roster: ServerFrame = {kind:'Roster',avatars:[{...avatar,accountId:other}],revision}
  const step = WalkSeqSchema.parse(7)
  assert.deepEqual(decodeFrame(JSON.stringify(welcome)), welcome)
  assert.deepEqual(decodeFrame('{"kind":"CampusChanged"}'), {kind:'CampusChanged'})
  assert.equal(decodeFrame('{"kind":"CampusChanged","extra":0}'), null)
  assert.equal(decodeFrame('{"kind":"RoleChanged","role":"Pilot"}'), null)
  assert.equal(decodeFrame(JSON.stringify({kind:'RoleChanged',role:'Monitor',lease})), null)
  assert.equal(decodeFrame('{"kind":"RoleChanged","role":"Occupied","lease":null}'), null)

  assert.equal(gateLines(gate,info.rules).length,2)
  assert.deepEqual(gateLines(null,null),[])
  assert.match(delegationFailure({kind:'command',error:{kind:'Forbidden',reason:'humanOnly'}}),/仅本人/)
  const initial = disconnected(accountId,{kind:'connecting',attempt:0})
  assert.equal(applyServerFrame(initial,welcome,'home').connection.kind,'stopped')
  const home = applyServerFrame(initial,{kind:'Welcome',info,gate,role:'Monitor'},'home')
  assert.equal(applyServerFrame(home,status,'home'),home)
  assert.equal(applyServerFrame(home,roster,'home'),home)
  const pilot = applyServerFrame(initial,welcome,'world')
  assert.equal(worldControl(pilot,0).canMove,false)
  const first = applyServerFrame(pilot,{...status,resolvedThrough:step},'world')
  assert.equal(worldControl(first,0).canMove,true)
  const back = {...self,avatar:{...avatar,tile:TileSchema.parse({x:2,y:5})}}
  const sameSeq = applyServerFrame(first,{...status,self:back,resolvedThrough:step},'world')
  assert.equal(sameSeq.self?.avatar.tile.x,2)
  assert.equal(applyServerFrame(sameSeq,{...status,resolvedThrough:WalkSeqSchema.parse(6)},'world'),sameSeq)
  assert.equal(applyServerFrame(first,{...status,self:{...self,avatar:{...avatar,accountId:other}}},'world'),first)
  const seen = applyServerFrame(first,roster,'world')
  assert.equal(seen.others.size,1)
  assert.equal(applyServerFrame(seen,roster,'world'),seen)
  assert.equal(applyServerFrame(seen,{...roster,avatars:[...roster.avatars,...roster.avatars]},'world'),seen)
  assert.equal(applyServerFrame(seen,{...roster,avatars:[]},'world').others.size,0)
  const nextGate = {...gate,presence:{...gate.presence,revision:revision2}}
  const changed = applyServerFrame(seen,{kind:'GateChanged',gate:nextGate},'world')
  assert.equal(changed.self,null)
  assert.equal(changed.resolvedThrough,null)
  assert.equal(changed.others.size,0)
  assert.equal(applyServerFrame(changed,status,'world'),changed)
  const monitor = applyServerFrame(first,{kind:'RoleChanged',role:'Monitor'},'world')
  assert.equal(monitor.lease,null)
  assert.equal(applyServerFrame(monitor,{...status,resolvedThrough:step},'world'),monitor)
  assert.equal(applyServerFrame(monitor,status,'world').self,self)
  const occupied = applyServerFrame(first,{kind:'RoleChanged',role:'Occupied'},'world')
  assert.equal(applyServerFrame(occupied,status,'world'),occupied)
  assert.equal(occupied.self,null)
  assert.equal(occupied.lease,null)
  assert.equal(occupied.resolvedThrough,null)
  const until = '2026-12-16T12:00:00.000Z'
  const temporary = AgentGateSchema.parse({
    presence:{...gate.presence,delegation:'Agent',manualUntil:until},blockers:['AgentOffline','HumanControl']
  })
  const expiring = applyServerFrame(first,{kind:'GateChanged',gate:temporary},'world')
  assert.equal(worldControl(expiring, Date.parse(until)-1).canMove,true)
  assert.equal(worldControl(expiring, Date.parse(until)).canTravel,false)

  // 对同一请求令牌交错 HTTP 与推送。迟到回执不能释放新提交锁。
  const selected = selectTravel(first,{kind:'portal',entrance:TileSchema.parse({x:3,y:6})})
  assert.ok(selected)
  assert.equal(travelLease(selected,first,0),lease)
  assert.equal(travelLease(selected,changed,0),null)
  assert.equal(travelLease(selected,occupied,0),null)
  const diagonal = selectTravel(first,{kind:'portal',entrance:TileSchema.parse({x:4,y:6})})
  assert.ok(diagonal)
  assert.equal(travelLease(diagonal,first,0),null)
  const enter = selectTravel(first,{kind:'enter',zoneId:ZoneIdSchema.parse('south')})
  assert.ok(enter)
  assert.equal(travelLease(enter,first,0),null)
  const token: TravelState = {kind:'submitting',selection:selected}
  assert.ok(travelBusy(token))
  const ok = {kind:'succeeded',result:self} satisfies {kind:'succeeded'; result:unknown}
  assert.deepEqual(finishTravel(token,token,first,ok),{kind:'awaitingWorld',selection:selected})
  assert.equal(finishTravel({...token},token,first,ok),'ignore')
  assert.equal(finishTravel(token,token,changed,ok),'ignore')
  assert.equal(finishTravel(token,token,first,{
    kind:'failed',failure:{kind:'command',error:{kind:'Forbidden',reason:'pilot'}}
  }),'recheck')

  // 同连接换区与重新授权都不复位步号。旧角色引用、旧版本和旧连接均不能发帧。
  const outgoing: ClientFrame[] = []
  type Callbacks = Parameters<typeof openWorldSocket>[0]
  function start() {
    let callbacks: Callbacks | undefined
    const end = bindLiveWorld({accountId,view:'world',session:1,beforeRetry:async()=>true}, handlers => {
      callbacks = handlers
      handlers.onState({kind:'connecting',attempt:0})
      return {view:'world', send:frame=>{outgoing.push(frame);return true},close:()=>{},reconnect:()=>{}}
    })
    function frame(f: ServerFrame) { callbacks?.onFrame(f) }
    frame(welcome)
    frame(status)
    return {end,frame}
  }
  const client = start()
  const grant = getLiveWorldSnap().connection
  const sender = senderFor(grant)
  assert.ok(sender.kind === 'pilot')
  assert.equal(sender.walk('N'),1)
  client.frame({kind:'GateChanged',gate:nextGate})
  client.frame({...status,revision:revision2})
  assert.equal(sender.walk('S'),null)
  const afterTravel = senderFor(grant)
  assert.ok(afterTravel.kind === 'pilot')
  assert.equal(afterTravel.stop(),2)
  client.frame({kind:'RoleChanged',role:'Occupied'})
  assert.equal(afterTravel.stop(),null)
  const waiting = senderFor(getLiveWorldSnap().connection)
  assert.ok(waiting.kind === 'occupied')
  assert.equal(waiting.takeOver(),true)
  client.frame({kind:'RoleChanged',role:'Pilot',lease:nextLease})
  client.frame({...status,revision:revision2})
  assert.equal(waiting.takeOver(),false)
  assert.equal(invalidatePilot(grant),false)
  const resumed = senderFor(getLiveWorldSnap().connection)
  assert.ok(resumed.kind==='pilot')
  assert.equal(resumed.walk('W'),3)
  assert.equal(invalidatePilot(getLiveWorldSnap().connection),true)
  assert.equal(getLiveWorldSnap().lease,null)
  assert.equal(resumed.stop(),null)
  const second = start()
  client.frame({kind:'RoleChanged',role:'Occupied'})
  client.end()
  const fresh = senderFor(getLiveWorldSnap().connection)
  assert.ok(fresh.kind==='pilot')
  assert.equal(fresh.stop(),1)
  second.end()
  assert.equal(fresh.stop(),null)
  assert.deepEqual(outgoing.map(f=>f.kind),['Walk','StopWalk','TakeOver','Walk','StopWalk'])
  assert.equal(getLiveWorldSnap().gate,null)
})
