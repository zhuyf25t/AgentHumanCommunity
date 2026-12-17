import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MarkReadAPI } from '../../../apis/chat/MarkReadAPI'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import { ReadRequestSchema } from '../../../apis/chat/objects/apiTypes/ReadRequest'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../apis/social/objects/circles/Circle'
import { expireSession, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import type { CommandState } from '../../../platform/async/CommandState'
import type { Resource } from '../../../platform/async/Resource'
import { useVisiblePoll } from '../../../platform/browser/useVisiblePoll'
import type { Failure } from '../../../platform/http/Failure'
import { getSocialSnap, useSocial } from '../../social/socialStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '../../world/stores/liveWorldStore'
import { getWorldInfoSnap, useWorldInfo } from '../../world/stores/worldStore'
import { forgetThread, getChatSnap, updateHistory, useChat } from '../chatStore'
import { chatAccess } from '../functions/chatAccess'
import { needsBackfill, readTarget } from '../functions/history'
import { fetchPage } from '../functions/loadHistory'
import type { ChatAccess } from '../objects/ChatAccess'
import type { ConversationController } from '../objects/ConversationController'
import type { ThreadHistory } from '../objects/ThreadHistory'
import { useNow } from './useNow'
import { useThreadEditor } from './useThreadEditor'

type Surface = 'world' | 'home'
const noCircles: readonly Circle[] = []
// 首页与世界页可能交接同一次已读上报。只共享在途工作，按登录版本隔离，不保存正文。
const pendingReads = new Map<string,Promise<void>>()
function accessNow(me: AccountId | null, id: ConversationId | null, surface: Surface, nearby: readonly Circle[]): ChatAccess {
  if (!id || !me) return {kind:'unavailable', reason:'checking'}
  const {relations, inbox} = getSocialSnap()
  const live = getLiveWorldSnap()
  const self = surface === 'world' && live.accountId === me ? live.self : null
  const agentAway = surface === 'world' && !self && live.gate?.presence.delegation === 'Agent'
  const preview = inbox.kind === 'ready' ? inbox.data.find(e => e.conversation === id) : undefined
  const local = self ? nearby.filter(c => c.scene === self.avatar.scene) : noCircles
  const access = chatAccess(me, id, relations.kind === 'ready' ? relations.data : null, preview,
    self?.avatar.tile ?? null, local, getWorldInfoSnap()?.rules ?? null, agentAway, self?.socialCooldownUntil, Date.now())
  if (access.kind === 'unavailable' && access.reason === 'denied' && inbox.kind !== 'ready' && inbox.kind !== 'empty')
    return {kind:'unavailable', reason:'checking'}
  return access
}

function revoked(f: Failure) {
  return f.kind === 'command' && (f.error.kind === 'NotFound' || f.error.kind === 'Forbidden')
}

export function useConversation(
  accountId: AccountId | null, refresh: () => void, surface: Surface, nearby: readonly Circle[] = noCircles
): ConversationController {
  const chat = useChat()
  const {relations,inbox} = useSocial()
  useWorldInfo()
  const version = getSessionVersion()
  const id = chat.open
  const circleOpen = !!id && relations?.circles.some(c => c.conversation === id)
  useLiveWorldSelect(s => circleOpen && s.self ? [s.self.avatar.scene, s.self.avatar.tile.x, s.self.avatar.tile.y].join('/') : null)
  useLiveWorldSelect(s => circleOpen && s.gate?.presence.delegation === 'Agent')
  const cooldown = useLiveWorldSelect(s => s.self?.socialCooldownUntil)
  const tier = relations?.friends.find(f => f.conversation === id)?.tier
  useNow(!!id && ((!!cooldown && Date.parse(cooldown) > Date.now()) ||
    (tier?.kind === 'Temporary' && Date.parse(tier.expiresAt) > Date.now())))
  const latest = useRef({nearby, refresh})
  useLayoutEffect(() => { latest.current = {nearby, refresh} })
  const access = accessNow(accountId, id, surface, nearby)
  const readable = access.kind !== 'unavailable' && chat.expanded && !chat.global
  const cached = id ? chat.histories.get(id) : undefined
  const scope = useMemo(() => ({
    mounted:false, id, owner: accountId, queue: Promise.resolve(), paging:false
  }), [id, accountId, version, readable, surface])
  useLayoutEffect(() => {
    scope.mounted = true
    return () => { scope.mounted = false }
  }, [scope])

  const current = useCallback(() => {
    const snap = getChatSnap()
    return !!accountId && isAccount(accountId,version) && scope.mounted && readable &&
      snap.open === id && snap.expanded && !snap.global && document.visibilityState === 'visible' &&
      accessNow(accountId, id, surface, latest.current.nearby).kind !== 'unavailable'
  }, [accountId, version, scope, id, surface, readable])

  useEffect(() => {
    if (id && access.kind === 'unavailable' && access.reason === 'denied' && getChatSnap().open === id &&
        accessNow(accountId,id,surface,latest.current.nearby).kind === 'unavailable') {
      forgetThread(id)
      latest.current.refresh()
    }
  }, [id, access.kind, access.kind === 'unavailable' ? access.reason : null, accountId, surface])

  const [loaded, setLoaded] = useState<{scope:typeof scope; result:CommandState<void>} | null>(null)
  const [earlier, setEarlier] = useState<{scope:typeof scope; result:CommandState<void>} | null>(null)
  const [error, setError] = useState<{scope:typeof scope; failure:Failure} | null>(null)

  // 首屏、重连补读和用户主动翻页共用一条队列，轮到翻页时才确定 before。
  const enqueue = useCallback(async (older: boolean, valid: () => boolean): Promise<boolean | 'transport'> => {
    if (!accountId || !id || !current()) return true
    let transport = false
    if (older) {
      if (scope.paging) return true
      scope.paging = true
      setEarlier({scope, result:{kind:'submitting'}})
    }
    const task = scope.queue.then(async () => {
      const before = older ? getChatSnap().histories.get(id)?.messages[0]?.seq : undefined
      if (older && before === undefined) return
      const result = await fetchPage(id,before,() => current() && valid())
      if (!result) return
      if (result.kind === 'failed') {
        if (expireSession(result.failure,accountId,version)) return
        if (revoked(result.failure)) {
          forgetThread(id)
          latest.current.refresh()
          return
        }
        transport = result.failure.kind === 'transport'
      }
      if (older) setEarlier({scope,result})
      else setLoaded({scope,result})
    })
    scope.queue = task.catch(() => undefined)
    try { await task } finally {
      if (older) {
        scope.paging = false
        setEarlier(old => old?.scope === scope && old.result.kind === 'submitting' ? null : old)
      }
    }
    return transport ? 'transport' : true
  }, [accountId,version,id,current,scope])
  const poll = useCallback((valid: () => boolean) => enqueue(false,valid), [enqueue])
  const refreshHistory = useVisiblePoll(readable ? accountId : null, 30000, poll)
  const preview = inbox.find(entry => entry.conversation === id)?.last
  const gap = !!cached && (needsBackfill(cached) ||
    !!preview && preview.seq > (cached.messages.at(-1)?.seq ?? cached.clearedTo))
  useEffect(() => {
    if (gap && readable && loaded?.scope === scope && loaded.result.kind === 'succeeded') refreshHistory()
  }, [gap, readable, scope, refreshHistory, loaded?.scope])

  const result = loaded?.scope === scope ? loaded.result : null
  let history: Resource<ThreadHistory>
  if (!readable) history = {kind:'idle'}
  else if (result?.kind === 'failed' && !cached?.messages.length) history = result
  else if (cached?.messages.length) history = {kind:'ready',data:cached}
  else if (result?.kind === 'succeeded') history = {kind:'empty'}
  else history = {kind:'loading'}

  // 已提交到 DOM 的本次快照才提供已读候选。确认后发布新快照，下一轮 effect 检查期间到达的消息。
  const [released, setReleased] = useState(0)
  const candidate = result?.kind === 'succeeded' && history.kind === 'ready' ? readTarget(history.data) : null
  useEffect(() => {
    if (!id || !accountId || !candidate || !current()) return
    const shown = getChatSnap().histories.get(id)
    if (!shown || candidate <= shown.reportedTo || !shown.messages.some(m => m.seq === candidate)) return
    const input = ReadRequestSchema.parse({conversation:id, upTo:candidate})
    const key = version + '/' + accountId + '/' + id
    const waiting = pendingReads.get(key)
    if (waiting) {
      let cancelled = false
      void waiting.then(() => { if (!cancelled && current()) setReleased(n => n + 1) })
      return () => { cancelled = true }
    }
    async function reportRead(target: ConversationId, owner: AccountId) {
      try {
        const response = await new MarkReadAPI(input).send()
        if (!isAccount(owner,version)) return
        if (response.kind === 'failed') {
          if (expireSession(response.failure,owner,version)) return
          if (revoked(response.failure)) { forgetThread(target); latest.current.refresh() }
          else if (current()) setError({scope,failure:response.failure})
          return
        }
        if (getChatSnap().histories.has(target)) updateHistory(target, old =>
          old.reportedTo >= input.upTo ? old : {...old, reportedTo:input.upTo})
        if (current()) setError(null)
        latest.current.refresh()
      } finally {
        pendingReads.delete(key)
      }
    }
    pendingReads.set(key,reportRead(id,accountId))
    return undefined
  }, [id,accountId,current,scope,version,candidate,result,released,cached?.reportedTo])

  const editor = useThreadEditor(id,accountId,version,access,current,
    target => accessNow(accountId,target,surface,latest.current.nearby), refresh)
  return {
    access:editor, history, refreshHistory, loadEarlier: () => { void enqueue(true,current) },
    earlier:earlier?.scope === scope ? earlier.result : {kind:'idle'},
    readError:error?.scope === scope ? error.failure : result?.kind === 'failed' ? result.failure : null
  }
}
