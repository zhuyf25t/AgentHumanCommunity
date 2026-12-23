import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GetGlobalChatAPI } from '../../../../apis/community/global/GetGlobalChatAPI'
import { SayGlobalAPI } from '../../../../apis/community/global/SayGlobalAPI'
import type { GlobalEpoch } from '../../../../apis/community/objects/global/GlobalEpoch'
import type { GlobalLine, GlobalSeq } from '../../../../apis/community/objects/global/GlobalLine'
import { GlobalTextSchema, normalizeGlobalDraft } from '../../../../apis/community/objects/global/GlobalText'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { expireSession, getSessionVersion, isAccount } from '../../../../app/session/sessionStore'
import type { CommandState } from '../../../../platform/async/CommandState'
import type { Resource } from '../../../../platform/async/Resource'
import { useVisiblePoll } from '../../../../platform/browser/useVisiblePoll'
import { isThrottled } from '../../../../platform/http/isThrottled'
import type { GlobalFeed } from './GlobalFeed'
import { keepGlobalDraft, recallGlobalDraft } from './globalDraft'
import { applyGlobalPage, applyGlobalPost, speakNote } from './mergeGlobalFeed'

// 转换换行、制表符和首尾空格。若规范化还会丢掉正文字符，让用户自行修改。
export function validateDraft(raw: string) {
  const normalized = normalizeGlobalDraft(raw)
  const expected = raw.replace(/[\r\n\t]/g, ' ').replace(/^ +| +$/g, '')
  return GlobalTextSchema.safeParse(expected === normalized ? normalized : '')
}

export function useGlobalChat(accountId: AccountId, visible: boolean) {
  const version = getSessionVersion()
  const [feed, setFeed] = useState<Resource<GlobalFeed>>({ kind: 'idle' })
  const [stale, setStale] = useState(false)
  const [command, setCommand] = useState<CommandState<GlobalLine>>({ kind: 'idle' })
  const [draft, holdDraft] = useState(() => recallGlobalDraft(accountId, version))
  const [retryAtMs, setRetryAt] = useState(0)
  const cache = useRef<GlobalFeed | null>(null)
  const posting = useRef(false)
  const waitUntil = useRef(0)
  const generation = useRef(0)
  const active = useRef(false)
  const edited = useRef(0)

  useEffect(() => {
    if (!visible || !retryAtMs) return
    let timer: number | undefined
    const check = () => {
      const left = retryAtMs - Date.now()
      if (left <= 0) setRetryAt(0)
      else timer = window.setTimeout(check, Math.min(left, 2_147_483_647))
    }
    check()
    return () => window.clearTimeout(timer)
  }, [retryAtMs, visible])

  const publish = useCallback((value: GlobalFeed) => {
    cache.current = value
    setStale(false)
    setFeed({ kind: 'ready', data: value })
  }, [])

  useLayoutEffect(() => {
    posting.current = false
    cache.current = null
    waitUntil.current = 0
    setRetryAt(0)
    holdDraft(recallGlobalDraft(accountId, version))
    setFeed({ kind: 'idle' })
    setCommand({ kind: 'idle' })
    return () => { generation.current++ }
  }, [accountId, version])

  useLayoutEffect(() => {
    active.current = visible
    if (visible) {
      const old = cache.current
      if (old) publish(applyGlobalPage(old, { epoch: old.epoch, gate: old.gate, lines: [] }, Date.now()))
      else setFeed({ kind: 'loading' })
    }
    return () => { active.current = false }
  }, [visible, version, accountId, publish])

  const read = useCallback(async (current: () => boolean) => {
    if (!active.current || !isAccount(accountId, version)) return false
    const start = generation.current
    const old = cache.current
    const page = await new GetGlobalChatAPI(old ? { epoch: old.epoch, after: old.after } : {}).send()
    if (start !== generation.current || !active.current || !current() || !isAccount(accountId, version)) return false
    if (page.kind === 'failed') {
      if (expireSession(page.failure, accountId, version)) return false
      if (page.failure.kind !== 'transport') {
        // 四秒后就会再读，限流不值得清空屏幕。
        if (!cache.current || !isThrottled(page)) setFeed(page)
        return true
      }
      // 网络抖一下时留住已经读到的消息，只提示可能不是最新。
      if (cache.current && (page.failure.reason === 'network' || page.failure.reason === 'timeout')) setStale(true)
      else setFeed(page)
      return 'transport'
    }
    // 合并返回时的最新快照，保留请求期间已举报的序号。
    publish(applyGlobalPage(cache.current, page.result, Date.now()))
    return true
  }, [accountId, version, publish])
  const refresh = useVisiblePoll(visible ? accountId : null, 4_000, read)

  function setDraft(text: string) {
    keepGlobalDraft(accountId, version, text)
    holdDraft(text)
  }

  function edit(text: string) {
    edited.current++
    setDraft(text)
    if (!posting.current) setCommand({ kind: 'idle' })
  }

  function cooldown(ms: number) {
    waitUntil.current = Date.now() + ms
    setRetryAt(waitUntil.current)
  }

  async function send(): Promise<void> {
    const before = cache.current
    if (!before || feed.kind !== 'ready' || posting.current || !active.current || document.hidden ||
        !isAccount(accountId, version) || waitUntil.current > Date.now() || speakNote(before.gate, Date.now())) return
    const parsed = validateDraft(draft)
    if (!parsed.success) {
      setCommand({ kind: 'failed', failure: { kind: 'command', error: {
        kind: 'Invalid', field: 'text', reason: 'globalText'
      } } })
      return
    }
    const start = generation.current
    const submitted = edited.current
    posting.current = true
    setCommand({ kind: 'submitting' })
    const result = await new SayGlobalAPI({ text: parsed.data }).send()
    if (start !== generation.current || !isAccount(accountId, version)) return
    posting.current = false
    if (result.kind === 'failed' && expireSession(result.failure, accountId, version)) return
    const latest = cache.current
    if (!latest || (latest.epoch !== before.epoch && (result.kind === 'failed' || result.result.epoch !== latest.epoch))) {
      setCommand({ kind: 'idle' })
      return
    }
    setCommand(result)
    if (result.kind === 'succeeded') {
      if (edited.current === submitted) setDraft('')
      cooldown(3_000)
      if (latest.epoch === result.result.epoch) {
        publish(applyGlobalPost(latest, result.result, Date.now()))
      } else {
        // 发送确认先发现重启。之前的 GET 已失效，新窗口必须从零补读。
        generation.current++
        cache.current = null
        setFeed({ kind: 'loading' })
      }
    } else if (result.failure.kind === 'command' && result.failure.error.kind === 'RateLimited') {
      cooldown(result.failure.error.retryAfterMs)
    }
    if (active.current) refresh()
  }

  function hideReported(epoch: GlobalEpoch, seq: GlobalSeq) {
    const old = cache.current
    if (!old || old.epoch !== epoch || !isAccount(accountId, version) ||
        !old.lines.some(line => line.seq === seq && line.from !== accountId)) return
    publish({ ...old, reported: new Set(old.reported).add(seq) })
  }

  return { feed, stale, command, draft, edit, send, hideReported, refresh, retryAtMs }
}
