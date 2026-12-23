import { useEffect, useLayoutEffect, useState } from 'react'
import { z } from 'zod/v3'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { getSessionVersion, useSession } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { PixelPanel } from '../../../../components/ui/PixelPanel'
import { showDockView } from '../../../../features/chat/chatStore'
import { SpriteFace } from '../../../../features/profile/components/SpriteFace'
import { useCards } from '../../../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../../../features/profile/usePlayerNames'
import { invitationKey, invitationText } from '../../../../features/social/functions/invitation'
import { remainingLabel, socialErrorText } from '../../../../features/social/functions/socialText'
import { useInvitationReply } from '../../../../features/social/hooks/useInvitationReply'
import { useSocial } from '../../../../features/social/socialStore'
import { useLiveWorldSelect } from '../../../../features/world/stores/liveWorldStore'
import { useNearby } from '../../circleStore'
import { advancePrompts, promptMode } from '../../functions/social/promptMode'
import type { PromptState } from '../../objects/PromptState'

type Props = { refresh: () => void }

function loadPromptState(storageKey: string): PromptState {
  const empty: PromptState = { head: null, arrived: new Map(), snoozed: new Set() }
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    const keys = z.array(z.string().min(1).max(256)).max(200).safeParse(raw)
    return keys.success ? { ...empty, snoozed: new Set(keys.data) } : empty
  } catch {
    return empty
  }
}

function usePrompts(me: AccountId, items: readonly Invitation[] | undefined) {
  const storageKey = 'ahc.invitation.snooze.' + me
  const [state, setState] = useState(() => loadPromptState(storageKey))
  const ticking = state.head !== null

  // 正在加载或读取失败时不能把所有收起标识当作已处理。
  useLayoutEffect(() => {
    if (!items) return
    const advance = () => {
      const now = Date.now()
      setState(old => advancePrompts(old, items, now))
    }
    advance()
    if (!ticking) return
    const timer = window.setInterval(advance, 1000)
    return () => window.clearInterval(timer)
  }, [items, ticking])

  const serialized = JSON.stringify([...state.snoozed])
  const loaded = items !== undefined
  useEffect(() => {
    if (!loaded) return
    try {
      localStorage.setItem(storageKey, serialized)
    } catch {
      // 浏览器拒绝持久化时，当前登录仍使用内存中的收起标识。
    }
  }, [storageKey, loaded, serialized])

  function snooze(keys: readonly string[]) {
    if (!items) return
    const now = Date.now()
    setState(old => advancePrompts({ ...old, snoozed: new Set([...old.snoozed, ...keys]) }, items, now))
  }
  return { mode: promptMode(state, items ?? [], Date.now()), snooze, count: state.arrived.size }
}

export function InvitationPrompts({ refresh }: Props) {
  const session = useSession()
  return session.kind === 'signedIn'
    ? <Prompts key={getSessionVersion()} me={session.actor.account.id} refresh={refresh} /> : null
}

function Prompts({ me, refresh }: Props & { me: AccountId }) {
  const { relations } = useSocial()
  const { mode, snooze, count } = usePrompts(me, relations?.incoming)
  const { pending, reply } = useInvitationReply(refresh)
  const nearby = useNearby()
  const cards = useCards()
  const invite = mode.kind === 'single' ? mode.invite : null
  usePlayerNames(invite ? [invite.from] : [])
  const agent = useLiveWorldSelect(s => invite && s.others.get(invite.from)?.controller.kind === 'Agent')
  const [error, showError] = useState<{ key: string; message: string } | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])

  async function respond(item: Invitation, accept: boolean) {
    showError(null)
    const result = await reply(item, accept)
    if (!result) return
    if (result.kind === 'failed') {
      showError({ key: invitationKey(item), message: socialErrorText(result.failure, Date.now()) })
    } else if (accept && 'scene' in result.result) {
      const circle = result.result
      setNotice(circle.members.includes(me) ? '已加入圈「' + circle.name + '」'
        : '已接受邀请，走进圈「' + circle.name + '」后才会加入。')
    }
  }

  if (mode.kind === 'none' && !notice) return null
  const entry = invite ? cards.get(invite.from) : null
  const card = entry?.kind === 'known' ? entry.card : null
  const goToInbox = () => showDockView('requests')
  return <section aria-label="邀请" data-invitations className="@container/invite pointer-events-auto grid max-w-[min(21rem,100vw-1rem)] gap-2 text-xs">
    {notice && <PixelPanel role="status" className="p-2">{notice}</PixelPanel>}
    {mode.kind === 'burst' && <PixelPanel data-testid="invitation-burst" data-count={mode.count}
      className="flex flex-wrap items-center gap-2 p-2 pointer-coarse:[&>button]:min-h-10">
      <strong className="mr-auto">{mode.count} 个新请求</strong>
      <PixelButton data-testid="invitation-more" onClick={goToInbox}>查看全部</PixelButton>
      <PixelButton data-testid="invitation-later" onClick={() => snooze(mode.keys)}>稍后</PixelButton>
    </PixelPanel>}
    {invite && relations && <PixelPanel key={invitationKey(invite)} data-testid="invitation-prompt"
      data-from={invite.from} data-subject={invite.subject.kind}
      data-circle={invite.subject.kind === 'ToCircle' ? invite.subject.circle : undefined}
      className="p-2">
      <div className="flex items-start gap-2">
        {card ? <SpriteFace skinId={card.face.skinId} className="h-9 w-9 shrink-0 rounded-control" />
          : <span className="h-9 w-9 shrink-0 rounded-control bg-raise" aria-hidden />}
        <div className="grid min-w-0 gap-1">
          <p className="m-0 [overflow-wrap:anywhere]">
            <strong>{card?.face.displayName ?? invite.from.slice(0, 8)}</strong>{' '}
            {invitationText(invite, [...nearby, ...relations.circles], relations.groups)}
          </p>
          {agent && <span data-testid="invitation-sender" data-kind="Agent"
            className="w-fit rounded-[3px] bg-agent/15 px-1.5 text-[11px] leading-5 text-agent">对方当前由 Agent 操控</span>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pointer-coarse:[&>button]:min-h-10">
        <span data-testid="invitation-countdown" className="mr-auto text-muted tabular-nums @max-[256px]/invite:w-full">
          {invite.expiresAt ? remainingLabel(invite.expiresAt, Date.now()) : '直到圈解散'}
        </span>
        <PixelButton data-testid="invitation-accept" tone="primary"
          disabled={pending(invite)} onClick={() => void respond(invite, true)}>接受</PixelButton>
        <PixelButton data-testid="invitation-decline" disabled={pending(invite)}
          onClick={() => void respond(invite, false)}>拒绝</PixelButton>
        <PixelButton data-testid="invitation-later" title="收进「请求」，不再弹出"
          onClick={() => snooze([invitationKey(invite)])}>稍后</PixelButton>
      </div>
      {error?.key === invitationKey(invite) && <p role="alert" className="mt-1">{error.message}</p>}
      {count > 1 && <button type="button" data-testid="invitation-more"
        className="mt-2 text-[11px] text-muted underline underline-offset-2" onClick={goToInbox}>
        还有 {count - 1} 个请求 · 查看全部
      </button>}
    </PixelPanel>}
  </section>
}
