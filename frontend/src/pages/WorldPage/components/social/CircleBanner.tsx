import { useRef, useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { JoinCircleAPI } from '../../../../apis/social/circles/JoinCircleAPI'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { PixelPanel } from '../../../../components/ui/PixelPanel'
import { openThread, showDockView, useChat } from '../../../../features/chat/chatStore'
import { socialErrorText } from '../../../../features/social/functions/socialText'
import { getLiveWorldSnap, useLiveWorld } from '../../../../features/world/stores/liveWorldStore'
import { getWorldInfoSnap, useWorldInfo } from '../../../../features/world/stores/worldStore'
import type { CommandState } from '../../../../platform/async/CommandState'
import { getNearbySnap, useNearbyState } from '../../circleStore'
import { circleBanner } from '../../functions/social/circleBanner'
import { circleStanding } from '../../functions/social/circleStanding'
import { useFadedCircle } from '../../hooks/useFadedCircle'
import { useSocialClock } from '../../hooks/useSocialClock'

type Props = { refresh: () => void }

export function CircleBanner({ refresh }: Props) {
  const session = useSession()
  const { accountId, self } = useLiveWorld()
  const state = useNearbyState()
  const radius = useWorldInfo()?.rules.circleRadius
  const faded = useFadedCircle(accountId, self?.avatar ?? null, state.kind === 'ready' ? state.data : null, radius)
  if (session.kind !== 'signedIn' || session.actor.account.id !== accountId || !self || radius === undefined) return null
  if (state.kind === 'failed') return <PixelPanel className="pointer-events-auto px-3 py-2 text-xs">
    附近的圈加载失败 <PixelButton onClick={refresh}>重试</PixelButton>
  </PixelPanel>
  if (state.kind !== 'ready') return null
  const selected = circleBanner(accountId, self.avatar.tile, state.data.filter(c => c.scene === self.avatar.scene), radius)
  if (selected) return <Banner key={selected.circle.id + '/' + selected.kind} {...selected} owner={accountId} refresh={refresh} />
  return faded === null ? null : <PixelPanel role="status" data-testid="circle-faded" className="pointer-events-auto px-3 py-2 text-xs [overflow-wrap:anywhere]">
    「{faded}」没等到足够的人，散了。人多一些的时候，再画一个。
  </PixelPanel>
}

function Banner({ owner, kind, circle, refresh }: Props & { owner: AccountId } &
  NonNullable<ReturnType<typeof circleBanner>>) {
  const [command, show] = useState<CommandState<Circle>>({ kind: 'idle' })
  const chat = useChat()
  const talking = chat.expanded && !chat.global && chat.open === circle.conversation
  const gathering = circle.phase.kind === 'Proposed' || circle.phase.kind === 'Forming'
  const now = useSocialClock(gathering)
  const pending = useRef(false)
  const version = getSessionVersion()

  async function join() {
    const { self, accountId } = getLiveWorldSnap()
    const radius = getWorldInfoSnap()?.rules.circleRadius
    if (!isAccount(owner, version) || pending.current || !self || owner !== accountId || radius === undefined) return
    const current = circleBanner(owner, self.avatar.tile, getNearbySnap().filter(c => c.scene === self.avatar.scene), radius)
    if (current?.kind !== 'joinable' || current.circle.id !== circle.id) return
    pending.current = true
    show({ kind: 'submitting' })
    const outcome = await new JoinCircleAPI({ circle: circle.id }).send()
    if (!isAccount(owner, version)) return
    if (outcome.kind === 'failed' && expireSession(outcome.failure, owner, version)) return
    pending.current = false
    show(outcome)
    refresh()
  }

  return <PixelPanel data-testid="circle-banner" data-circle={circle.id} data-kind={kind}
    className="pointer-events-auto px-3 py-2 text-xs">
    <div className="flex items-center justify-between gap-2">
      <span className="grid min-w-0 gap-0.5">
        <b className="truncate text-[13px]" title={circle.name}>{circle.name}</b>
        <span className="break-keep text-muted">{circleStanding(owner, kind, circle, now)}</span>
      </span>
      <span className="flex shrink-0 gap-1.5">
        {/* 开放入圈、改名、存成永久群都在通讯录里，成圈时给圈主指个路。 */}
        {kind === 'member' && circle.phase.kind === 'Settled' && circle.creator === owner && <PixelButton data-testid="circle-manage"
          className="pointer-coarse:min-h-10!" title="开放入圈、改名、存成永久群" onClick={() => showDockView('contacts')}>管理</PixelButton>}
        {/* 人已经在圈里，聊天就在手边，不必再去会话里找。 */}
        {kind === 'member' && !talking && <PixelButton className="pointer-coarse:min-h-10!" data-testid="circle-talk"
          onClick={() => openThread(circle.conversation, 'list')}>说话</PixelButton>}
        {kind === 'joinable' && <PixelButton className="pointer-coarse:min-h-10!" data-testid="circle-join"
          pending={command.kind === 'submitting'} disabled={command.kind === 'succeeded'}
          onClick={() => void join()}>{command.kind === 'succeeded' ? '已加入' : '加入'}</PixelButton>}
      </span>
    </div>
    {kind === 'joinable' && command.kind === 'failed' && <p role="alert" className="mt-1">
      {socialErrorText(command.failure, now)}
    </p>}
  </PixelPanel>
}
