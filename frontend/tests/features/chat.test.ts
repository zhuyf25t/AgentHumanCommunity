import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConversationIdSchema, type ConversationId } from '@/apis/chat/objects/ConversationId'
import { MessageSeqSchema } from '@/apis/chat/objects/MessageSeq'
import { InboxEntrySchema } from '@/apis/chat/objects/apiTypes/InboxEntry'
import { MessageSchema } from '@/apis/chat/objects/messages/Message'
import { RelationsSchema } from '@/apis/social/objects/apiTypes/Relations'
import { CircleSchema } from '@/apis/social/objects/circles/Circle'
import { FriendshipSchema } from '@/apis/social/objects/friends/Friendship'
import { GroupSchema } from '@/apis/social/objects/groups/Group'
import { InvitationSchema } from '@/apis/social/objects/invitations/Invitation'
import { GameRulesSchema } from '@/apis/world/objects/GameRules'
import { TileSchema } from '@/apis/world/objects/Tile'
import { GetHistoryAPI } from '@/apis/chat/GetHistoryAPI'
import { afterClear, clearPoint, emptyHistory, mergeHistory, readTarget } from '@/features/chat/functions/history'
import { fetchPage } from '@/features/chat/functions/loadHistory'
import { chatAccess } from '@/features/chat/functions/chatAccess'
import { orderedFriends, promotionState } from '@/features/chat/functions/contacts'
import { authorLabel, draftRoom, joinMixed, parseDraft, riskNotes, systemText, thinkingSince } from '@/features/chat/functions/messageText'
import { mentionsMe, threadSections } from '@/features/chat/functions/threadSections'
import { closeThread, forgetThread, getChatSnap, openThread, resetChat, setChatExpanded, setGlobalChat, showDockView, updateHistory } from '@/features/chat/chatStore'
import { applySocialRelay, getSocialSnap, resetSocial, updateSocial } from '@/features/social/socialStore'
import { fixtures } from '../apis/samples'
import { another, at, login, me, now, peer, uuid } from './socialFixtures'

const a = ConversationIdSchema.parse(uuid(11))
const b = ConversationIdSchema.parse(uuid(12))
const c = ConversationIdSchema.parse(uuid(13))
const rules = GameRulesSchema.parse(fixtures.rules)
const seq = (n:number) => MessageSeqSchema.parse(n)
function msg(index:number, conversation:ConversationId = a, id = peer, body = '正文') {
  return MessageSchema.parse({conversation, seq:index,body,author:{kind:'Player',id,via:'Agent'},flags:[],sentAt:at(index)})
}
const empty = RelationsSchema.parse({friends:[],circles:[],groups:[],incoming:[],outgoing:[],blocked:[]})
beforeEach(() => { login(); resetSocial(); resetChat() })
afterEach(() => {vi.restoreAllMocks()})

it('5、4、5 乱序推送按会话隔离，预览和已读不会倒退', () => {
  const row = InboxEntrySchema.parse({conversation:a,channel:{kind:'Direct'},unread:1,last:msg(3)})
  updateSocial(s => ({...s,inbox:{kind:'ready',data:[row]}}))
  updateHistory(a,h => ({...h,reportedTo:seq(3)}))
  updateHistory(b,h => h)
  for (const message of [msg(5),msg(4),msg(5),msg(5,b)]) {
    applySocialRelay(me,{kind:'Chat',event:{kind:'Posted',message}})
  }
  const histories = getChatSnap().histories
  expect(histories.get(a)?.messages.map(m=>m.seq)).toEqual([4,5])
  expect(histories.get(b)?.messages.map(m=>m.seq)).toEqual([5])
  expect(histories.get(a)?.reportedTo).toBe(3)
  expect(getSocialSnap().inbox).toMatchObject({kind:'ready',data:[{unread:1,last:{seq:5}}]})
})

it('清空上界冻结，迟到的旧页和异会话消息不会复活', () => {
  const history = mergeHistory(a,{...emptyHistory(),reportedTo:seq(5)},[msg(4),msg(5)])
  const point = clearPoint(history,{conversation:a,channel:{kind:'Direct'},unread:2,last:msg(7)})
  expect(point).toBe(7)
  expect(clearPoint(history,{conversation:b,channel:{kind:'Direct'},unread:1,last:msg(10,b)})).toBe(5)
  const gap = mergeHistory(a,history,[msg(8)])
  expect(readTarget(gap)).toBeNull()
  const cleared = afterClear(gap,point)
  const late = mergeHistory(a,cleared,[msg(6),msg(7),msg(9,b)])
  expect(late.messages).toEqual([msg(8)])
  expect(afterClear(late,seq(3)).reportedTo).toBe(7)
  expect(readTarget(late)).toBe(8)
})

it('重连跨两页时会沿最小序号读到与旧段相接，短页剔除已被其他设备清空的旧段',async () => {
  updateHistory(a,h=>mergeHistory(a,h,[msg(4)]))
  const api = vi.spyOn(GetHistoryAPI.prototype,'send')
  for (const [high,size] of [[111,50],[61,50],[11,11]] satisfies [number,number][]) {
    api.mockResolvedValueOnce({kind:'succeeded',result:Array.from({length:size},(_,index)=>msg(high-index))})
  }
  const result = await fetchPage(a,undefined,()=>true)
  expect(result?.kind).toBe('succeeded')
  expect(api).toHaveBeenCalledTimes(3)
  expect(getChatSnap().histories.get(a)?.messages).toHaveLength(111)
  api.mockResolvedValueOnce({kind:'succeeded',result:[msg(112)]})
  await fetchPage(a,undefined,()=>true)
  expect(getChatSnap().histories.get(a)).toMatchObject({clearedTo:111,messages:[msg(112)],reachedStart:true})
})

it('面板保留来源和当前会话，退出旧会话不关闭新目标', () => {
  showDockView('contacts')
  openThread(a)
  setChatExpanded(false)
  setChatExpanded(true)
  expect(getChatSnap()).toMatchObject({open:a,view:'contacts',expanded:true})
  openThread(b)
  closeThread(a)
  forgetThread(a)
  setGlobalChat(true)
  expect(getChatSnap()).toMatchObject({open:b,global:true})
  showDockView('requests')
  expect(getChatSnap()).toMatchObject({open:null,view:'requests',global:false})
  openThread(a)
  expect(getChatSnap().view).toBe('list')
})

it('确认清空后首次推送相隔多页，补到个人下界前不报告已读', async () => {
  updateHistory(a,h=>mergeHistory(a,afterClear(h,seq(5)),[msg(111)]))
  const known = getChatSnap().histories.get(a)
  expect(known && readTarget(known)).toBeNull()
  const api = vi.spyOn(GetHistoryAPI.prototype,'send')
  for (const [high,size] of [[111,50],[61,50],[11,6]] satisfies [number,number][]) {
    api.mockResolvedValueOnce({kind:'succeeded',result:Array.from({length:size},(_,index)=>msg(high-index))})
  }
  await fetchPage(a,undefined,()=>true)
  const result = getChatSnap().histories.get(a)
  expect(result?.messages).toHaveLength(106)
  expect(result && readTarget(result)).toBe(111)
})

const friend = FriendshipSchema.parse({other:peer,conversation:a,tier:{kind:'Temporary',expiresAt:at(1)},progress:{mine:8,theirs:2,needed:3}})
const circle = CircleSchema.parse({id:uuid(9),conversation:b,creator:me,scene:'school',center:{x:6,y:6},
  members:[me,peer],phase:{kind:'Settled',openness:'Open'},name:'晚风'})
const group = GroupSchema.parse({id:uuid(10),conversation:c,name:'读书',members:[me,peer,another],owner:peer,phase:{kind:'Active'}})
const direct = InboxEntrySchema.parse({conversation:a,channel:{kind:'Direct'},unread:0,last:{...msg(5),sentAt:at(-86400000)}})

it('权限由有效关系、成员身份和当前场景决定，主页只允许私聊和活动群发言', () => {
  const rel = {...empty,friends:[friend],groups:[group],circles:[circle]}
  const here = TileSchema.parse(circle.center)
  expect(chatAccess(me,a,rel,undefined,null,[],rules,true,undefined,now)).toEqual({kind:'writable'})
  expect(chatAccess(me,a,rel,direct,null,[],rules,false,undefined,now+1)).toMatchObject({reason:'expiredFriend'})
  expect(chatAccess(me,a,{...rel,blocked:[peer]},direct,here,[],rules,false,undefined,now)).toMatchObject({reason:'denied'})
  expect(chatAccess(me,b,rel,undefined,here,[],rules,false,undefined,now)).toMatchObject({reason:'outOfCircle'})
  expect(chatAccess(me,b,rel,undefined,null,[circle],rules,false,undefined,now)).toMatchObject({kind:'readOnly'})
  expect(chatAccess(me,b,rel,undefined,here,[circle],rules,false,undefined,now)).toEqual({kind:'writable'})
  expect(chatAccess(me,b,{...rel,circles:[{...circle,members:[peer]}]},undefined,here,[circle],rules,false,undefined,now)).toMatchObject({reason:'denied'})
  expect(chatAccess(me,c,rel,undefined,null,[],rules,true,undefined,now)).toEqual({kind:'writable'})
  expect(chatAccess(me,c,{...rel,groups:[{...group,phase:{kind:'Voting',deadline:at(10),needed:3}}]},undefined,null,[],rules,false,undefined,now)).toMatchObject({reason:'voting'})
  expect(group.phase.kind).toBe('Active')
})

it('预览只归入一个分区，精确识别 @账号名，恰好一天归入更早', () => {
  const mention = InboxEntrySchema.parse({conversation:b,channel:{kind:'InCircle',circle:circle.id},unread:2,last:msg(7,b,peer,'@player 来吗')})
  const unread = InboxEntrySchema.parse({conversation:c,channel:{kind:'InGroup',group:group.id},unread:8,last:msg(1,c,peer,'@player_a')})
  expect(mentionsMe(unread,'player')).toBe(false)
  expect(threadSections([unread,mention,direct,mention],[circle],'player',now)).toEqual([
    {kind:'mention',entries:[mention]},{kind:'unread',entries:[unread]},{kind:'older',entries:[direct]}
  ])
})

it('临时好友必须双方达标，升级请求未过期时不再提供申请', () => {
  const permanent = FriendshipSchema.parse({other:another,conversation:b,tier:{kind:'Permanent'}})
  expect(orderedFriends([permanent,friend],now)).toEqual([friend,permanent])
  expect(orderedFriends([friend,permanent],now+1)).toEqual([permanent])
  expect(promotionState(friend,[],now)).toBe('collecting')
  const ready = {...friend,progress:{mine:8,theirs:3,needed:3}}
  expect(promotionState(ready,[],now)).toBe('ready')
  const invite = InvitationSchema.parse({from:me,to:peer,subject:{kind:'Promote'},expiresAt:at(1)})
  expect(promotionState(ready,[invite],now)).toBe('pending')
  const asked = InvitationSchema.parse({from:peer,to:me,subject:{kind:'Promote'},expiresAt:at(1)})
  expect(promotionState(ready,[],now,[asked])).toBe('asked')
  expect(promotionState(ready,[],now + 2,[asked])).not.toBe('asked')
})

it('正文清理与 JVM 一致，按码点计长，按写入时的作者标识显示', () => {
  expect(parseDraft(' \u200b甲\ud800\n乙\0\ufeff ')).toBe('甲\n乙')
  expect(parseDraft('🌱'.repeat(500))).not.toBeNull()
  expect(parseDraft('🌱'.repeat(501))).toBeNull()
  expect(parseDraft('\u2060\u2061')).toBeNull()
  // 剩余字数与能不能发用同一把尺子：表情算一个字，首尾空白不算。
  expect(draftRoom('🌱'.repeat(449))).toBeNull()
  expect(draftRoom(' ' + '🌱'.repeat(450) + ' ')).toEqual({ over: false, text: '还能写 50 字' })
  expect(draftRoom('🌱'.repeat(500))?.over).toBe(false)
  expect(draftRoom('🌱'.repeat(503))).toMatchObject({ over: true, text: expect.stringContaining('超出 3 字') })
  expect(authorLabel(msg(4).author)).toBe('Agent')
  expect(riskNotes(['ContainsUrl','CredentialLike','InstructionLike','CodeLike'])).toEqual(['含链接','疑似凭证','疑似指令','含代码'])
  expect(joinMixed(['咱们','agent_2','聊天'])).toBe('咱们 agent_2 聊天')
  expect(systemText('abc 与 def 成为临时好友',id=>id==='def'?'你':null)).toBe('你和 abc 成为临时好友')
  expect(systemText('abc 和 def 成为了永久好友。',id=>id==='def'?'你':null)).toBe('你和 abc 成为了永久好友。')
  expect(systemText('@abc 创建了圈子「晚风」。',id=>id==='abc'?'你':null)).toBe('你创建了圈子「晚风」。')
  expect(systemText('普通正文',()=> '替换')).toBe('普通正文')
  const messages = [msg(1), msg(2,a,me)]
  expect(thinkingSince(messages,me,peer,null)).toBe(now+2)
  expect(thinkingSince(messages,me,peer,'Human')).toBeNull()
})
