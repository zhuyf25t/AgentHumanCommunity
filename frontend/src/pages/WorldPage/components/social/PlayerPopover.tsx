import { useEffect, useRef, useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { InviteCircleAPI } from '../../../../apis/social/circles/InviteCircleAPI'
import { BlockAPI } from '../../../../apis/social/friends/BlockAPI'
import { UnblockAPI } from '../../../../apis/social/friends/UnblockAPI'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import type { CircleId } from '../../../../apis/social/objects/circles/CircleId'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import type { IdempotencyKey } from '../../../../apis/system/objects/IdempotencyKey'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { ProgressBar } from '../../../../components/ui/ProgressBar'
import { openThread } from '../../../../features/chat/chatStore'
import { AboutBlock, CampusLine } from '../../../../features/profile/components/CampusBadges'
import { AvatarTile } from '../../../../features/profile/components/AvatarTile'
import { useCards } from '../../../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../../../features/profile/usePlayerNames'
import { socialErrorText } from '../../../../features/social/functions/socialText'
import { useAcquaint } from '../../../../features/social/hooks/useAcquaint'
import { useInvitationReply } from '../../../../features/social/hooks/useInvitationReply'
import { getSocialSnap, useSocial } from '../../../../features/social/socialStore'
import { getLiveWorldSnap, useLiveWorld } from '../../../../features/world/stores/liveWorldStore'
import { useWorldInfo } from '../../../../features/world/stores/worldStore'
import { newIdempotencyKey } from '../../../../platform/http/newIdempotencyKey'
import { contactStatus } from '../../functions/social/contactStatus'
import { invitableCircles } from '../../functions/social/invitableCircles'
import { inviteHint } from '../../functions/social/inviteHint'
import { usePlayerPopover } from '../../hooks/usePlayerPopover'
import { useRepel } from '../../hooks/useRepel'
import { useSocialClock } from '../../hooks/useSocialClock'
import { ReportForm } from './ReportForm'

type Props = {
  accountId: AccountId
  at: { x: number; y: number }
  onClose: () => void
  refresh: () => void
  /** 走到对方身边。不能自己走动时为 null。 */
  onApproach: (() => void) | null
}
type PopoverMode = 'actions' | 'circles' | 'confirmBlock' | 'report'

export function PlayerPopover(props: Props) {
  const session = useSession()
  const { accountId: owner, others, gate } = useLiveWorld()
  const target = others.get(props.accountId)
  const visible = !!target && target.scene === gate?.presence.scene && owner !== props.accountId
  const { onClose } = props
  useEffect(() => { if (!visible) onClose() }, [visible, onClose])
  if (!visible || session.kind !== 'signedIn' || session.actor.account.id !== owner) return null
  return <PlayerCard key={getSessionVersion() + '/' + props.accountId + '/' + gate?.presence.revision}
    {...props} me={owner} />
}

function PlayerCard({ accountId: id, at, onClose, refresh, onApproach, me }: Props & { me: AccountId }) {
  const version = getSessionVersion()
  const box = usePlayerPopover(at, onClose)
  const { self, others } = useLiveWorld()
  const player = others.get(id)
  const rules = useWorldInfo()?.rules
  const { relations, relationState } = useSocial()
  const cards = useCards()
  usePlayerNames([id])
  const { greet, status } = useAcquaint(refresh)
  const { pending: answering, reply } = useInvitationReply(refresh)
  const [mode, changeMode] = useState<PopoverMode>('actions')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [invited, setInvited] = useState<ReadonlySet<CircleId>>(new Set())
  const keys = useRef(new Map<CircleId, IdempotencyKey>())
  const submittingRef = useRef(false)
  const now = useSocialClock(true)
  const closeCurrent = () => { if (box.current) onClose() }
  const repel = useRepel(id, closeCurrent, now)
  if (!player) return null
  const entry = cards.get(id)
  const card = entry?.kind === 'known' ? entry.card : null
  const hp = player.controller.kind === 'Agent' ? player.controller.hp : null
  const distance = self && self.avatar.scene === player.scene
    ? Math.hypot(player.tile.x - self.avatar.tile.x, player.tile.y - self.avatar.tile.y) : null
  const tooFar = distance !== null && rules ? Math.max(0, Math.ceil(distance - rules.interactRadius)) : null
  const greeting = status(id)
  const { friend, blocked, pending, asked } = contactStatus(id, relations, greeting, now)
  const relation = !relations ? '正在核对关系' : blocked ? '已屏蔽'
    : !friend ? '陌生' : friend.tier.kind === 'Permanent' ? '永久好友' : '临时好友'
  const circles = relations ? invitableCircles(me, id, true, relations).filter(c => !invited.has(c.id)) : []
  const busy = submitting || greeting.kind === 'submitting' || repel.command.kind === 'submitting'
  const feedback = note || (greeting.kind === 'failed' ? socialErrorText(greeting.failure, now)
    : repel.command.kind === 'failed' ? socialErrorText(repel.command.failure, now)
    : repel.command.kind === 'succeeded' ? '已驱赶。HP 归零后，TA 会回到总图。'
    : asked ? 'TA 想和你搭话' : pending && !friend ? '已搭话，等待对方回应' : '')

  async function invite(circle: Circle) {
    if (submittingRef.current || !isAccount(me, version)) return
    const live = getLiveWorldSnap()
    const current = getSocialSnap().relations
    const seen = live.others.get(id)
    const visible = !!seen && live.accountId === me && seen.scene === live.gate?.presence.scene
    if (current.kind !== 'ready' || !invitableCircles(me, id, visible, current.data).some(c => c.id === circle.id)) return
    let key: IdempotencyKey
    try {
      key = keys.current.get(circle.id) ?? newIdempotencyKey()
    } catch {
      setNote('浏览器缺少安全随机源，请更换浏览器重试。')
      return
    }
    keys.current.set(circle.id, key)
    submittingRef.current = true
    setSubmitting(true)
    setNote('')
    const result = await new InviteCircleAPI({ to: id, circle: circle.id, key }).send()
    if (!isAccount(me, version)) return
    submittingRef.current = false
    setSubmitting(false)
    if (result.kind === 'succeeded') {
      keys.current.delete(circle.id)
      setInvited(old => new Set(old).add(circle.id))
      setNote('已邀请进圈「' + circle.name + '」，等待对方接受并到场。')
      changeMode('actions')
      refresh()
    } else {
      if (expireSession(result.failure, me, version)) return
      if (result.failure.kind === 'command') keys.current.delete(circle.id)
      setNote(socialErrorText(result.failure, Date.now()))
    }
  }

  async function accept(invitation: Invitation) {
    setNote('')
    const result = await reply(invitation, true)
    if (result?.kind === 'failed') setNote(socialErrorText(result.failure, Date.now()))
  }

  async function toggleBlock() {
    const current = getSocialSnap().relations
    if (submittingRef.current || !isAccount(me, version) || current.kind !== 'ready' ||
        current.data.blocked.includes(id) !== blocked || (!blocked && mode !== 'confirmBlock')) return
    submittingRef.current = true
    setSubmitting(true)
    const api = blocked ? new UnblockAPI({ other: id }) : new BlockAPI({ other: id })
    const result = await api.send()
    if (!isAccount(me, version)) return
    submittingRef.current = false
    setSubmitting(false)
    changeMode('actions')
    if (result.kind === 'succeeded') {
      setNote(blocked ? '已解除屏蔽。原好友关系不会恢复。' : '已屏蔽，已移除好友关系与待处理邀请。')
      refresh()
    } else if (!expireSession(result.failure, me, version)) {
      setNote(socialErrorText(result.failure, Date.now()))
    }
  }

  return <div ref={box} data-testid="player-popover" data-account={id} role="dialog" aria-label="名片"
    className="hud-scale absolute z-30 grid max-h-[calc(100%-24px)] w-[292px] max-w-[calc(100%-24px)] grid-cols-1 gap-2.5 overflow-y-auto rounded-panel border-2 border-edge bg-panel-solid p-3 text-sm text-text shadow-[4px_4px_0_rgb(29_47_47/0.3)]">
    <header className="flex items-center gap-2.5">
      {card ? <AvatarTile skinId={card.face.skinId} size="md" tone={hp !== null ? 'agent' : 'human'} />
        : <span aria-hidden className="size-20 shrink-0 rounded-[4px] border-2 border-edge/30 bg-raise" />}
      <div className="min-w-0 flex-1">
        <h3 className="m-0 line-clamp-2 text-[15px] leading-snug font-bold [overflow-wrap:anywhere]">{card?.face.displayName ?? id.slice(0, 8)}</h3>
        <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {card ? '@' + card.handle : entry?.kind === 'unknown' ? '名片暂不可用' : '名片加载中…'}
          <span className={'rounded-[3px] px-1.5 text-[11px] ' + (hp !== null ? 'bg-agent/20 text-agent' : 'bg-human/20 text-human')}>
            {hp !== null ? 'Agent 托管中' : '人类'}
          </span>
        </p>
        {card && <CampusLine face={card.face} />}
      </div>
      <button type="button" aria-label="关闭名片" className="-mt-1 -mr-1 ml-auto grid size-8 shrink-0 place-items-center self-start rounded-control text-lg text-muted hover:bg-raise hover:text-text pointer-coarse:size-10" onClick={onClose}>×</button>
    </header>
    {card?.face.bio && <p className="m-0 text-[13px] text-muted [overflow-wrap:anywhere]">{card.face.bio}</p>}
    {card && <AboutBlock about={card.face.about} />}
    {hp !== null && <div data-testid="popover-hp" className="flex items-center gap-1.5 text-xs text-muted">
      HP {rules && <ProgressBar label="HP" value={hp} max={rules.hpMax} />}
      <span className="shrink-0">{hp}{rules && '/' + rules.hpMax}</span>
    </div>}
    <div className="flex flex-wrap gap-1">
      {card?.face.tags.map(tag => <span key={tag} className="rounded-[3px] border border-edge/20 bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
      <span className="rounded-[3px] border border-edge/40 bg-gold/25 px-1.5 text-xs font-bold text-edge">{relation}</span>
    </div>
    {mode === 'circles' && <div className="grid gap-1.5">
      <p className="m-0 text-xs text-muted">{circles.length ? '邀请免费，对方接受并到场后加入。' : inviteHint(me, id, relations?.circles ?? [])}</p>
      {circles.map(circle => <PixelButton key={circle.id} data-testid="popover-pick-circle"
        className="justify-start!" disabled={busy} onClick={() => void invite(circle)}>{circle.name}</PixelButton>)}
      <PixelButton disabled={busy} onClick={() => changeMode('actions')}>返回</PixelButton>
    </div>}
    {mode === 'report' && <ReportForm target={{ kind: 'player', account: id }} {...(card ? { name: card.face.displayName } : {})}
      onClose={() => changeMode('actions')} onReported={() => {
        changeMode('actions')
        setNote('举报已提交给管理员，未自动屏蔽对方。')
      }} />}
    {mode === 'confirmBlock' && <div className="grid gap-1.5 rounded-control bg-danger/10 p-2 text-xs">
      屏蔽会移除好友关系与待处理邀请，解除屏蔽不会恢复好友。
      <div className="flex gap-2">
        <PixelButton data-testid="confirm-ok" disabled={busy || blocked} onClick={() => void toggleBlock()}>确认屏蔽</PixelButton>
        <PixelButton data-testid="confirm-cancel" disabled={busy} onClick={() => changeMode('actions')}>取消</PixelButton>
      </div>
    </div>}
    {mode === 'actions' && <div className="flex flex-wrap items-center gap-1.5 empty:hidden pointer-coarse:[&>button]:min-h-10">
      {relationState.kind === 'failed' && <PixelButton onClick={refresh}>重试加载关系</PixelButton>}
      {onApproach && !!tooFar && !blocked && <PixelButton data-testid="popover-approach" tone="primary"
        onClick={() => { onApproach(); onClose() }}>走过去</PixelButton>}
      {asked && <PixelButton data-testid="popover-accept" tone="primary" pending={answering(asked)}
        onClick={() => void accept(asked)}>接受搭话</PixelButton>}
      {relations && !friend && !blocked && !asked && <PixelButton data-testid="popover-greet" tone={tooFar ? 'plain' : 'primary'}
        disabled={busy || pending || tooFar !== 0} onClick={() => { setNote(''); void greet(id) }}>
        {pending ? '等待回应' : <>搭话{rules && ` · ${rules.acquaintCost} MP`}</>}
      </PixelButton>}
      {friend && !blocked && <PixelButton data-testid="popover-chat" tone={onApproach && tooFar ? 'plain' : 'primary'}
        onClick={() => { openThread(friend.conversation); onClose() }}>私聊</PixelButton>}
      {relations && !blocked && <PixelButton data-testid="popover-invite" disabled={busy}
        onClick={() => { setNote(''); changeMode('circles') }}>邀请进圈</PixelButton>}
      {repel.enabled && rules && <PixelButton data-testid="popover-repel" className="text-hp!" disabled={busy}
        title={'消耗 ' + rules.repelCost + ' MP，造成 ' + rules.repelDamage + ' 点伤害'}
        onClick={() => { setNote(''); void repel.repel() }}>驱赶 · {rules.repelCost} MP</PixelButton>}
    </div>}
    <div className="flex items-center gap-1 pointer-coarse:[&>button]:min-h-10">
      <p className="m-0 mr-auto min-w-0 text-xs text-muted" role="status">
        {feedback || (distance === null ? '等待确认位置' : tooFar && !friend && !blocked
          ? '再走近 ' + tooFar + ' 格才能搭话' : '距离 ' + distance.toFixed(1) + ' 格')}
      </p>
      {mode === 'actions' && relations && <PixelButton data-testid="popover-block" tone="quiet" className="shrink-0 px-2!" disabled={busy}
        onClick={() => { setNote(''); if (blocked) void toggleBlock(); else changeMode('confirmBlock') }}>
        {blocked ? '解除屏蔽' : '屏蔽'}
      </PixelButton>}
      {mode === 'actions' && <PixelButton data-testid="popover-report" tone="quiet" className="shrink-0 px-2!" disabled={busy}
        onClick={() => { setNote(''); changeMode('report') }}>举报</PixelButton>}
    </div>
  </div>
}
