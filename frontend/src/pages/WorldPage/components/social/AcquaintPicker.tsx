import { useRef, useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { BlockAPI } from '../../../../apis/social/friends/BlockAPI'
import { expireSession, getSessionSnap, getSessionVersion, isAccount } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { pixelPanelClass } from '../../../../components/ui/PixelPanel'
import { SpriteFace } from '../../../../features/profile/components/SpriteFace'
import { useCards } from '../../../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../../../features/profile/usePlayerNames'
import { codePoints, socialErrorText } from '../../../../features/social/functions/socialText'
import { useAcquaint } from '../../../../features/social/hooks/useAcquaint'
import { useInvitationReply } from '../../../../features/social/hooks/useInvitationReply'
import { useSocial } from '../../../../features/social/socialStore'
import { useWorldInfo } from '../../../../features/world/stores/worldStore'
import type { CommandState } from '../../../../platform/async/CommandState'
import { contactStatus } from '../../functions/social/contactStatus'
import { useSocialClock } from '../../hooks/useSocialClock'
import { useSocialDialog } from '../../hooks/useSocialDialog'
import type { Nearby } from '../../objects/Nearby'

type Props = {
  nearby: readonly Nearby[]
  onClose: () => void
  refresh: () => void
}

export function AcquaintPicker({ nearby, onClose, refresh }: Props) {
  const { relations, relationState } = useSocial()
  const cards = useCards()
  const rules = useWorldInfo()?.rules
  usePlayerNames(nearby.map(p => p.accountId))
  const { status, greet } = useAcquaint(refresh)
  const { pending: answering, reply } = useInvitationReply(refresh)
  const [refused, setRefused] = useState<{ from: AccountId; text: string } | null>(null)
  const [opening, setOpening] = useState('')
  const [confirm, setConfirm] = useState<AccountId | null>(null)
  const [blocks, setBlocks] = useState<ReadonlyMap<AccountId, CommandState<void>>>(new Map())
  const blocking = useRef(new Set<AccountId>())
  const now = useSocialClock(nearby.length > 0)
  const dialog = useSocialDialog(onClose)
  const tooLong = codePoints(opening.trim()) > 200

  async function accept(invitation: Invitation) {
    setRefused(null)
    const result = await reply(invitation, true)
    if (result?.kind === 'failed') setRefused({ from: invitation.from, text: socialErrorText(result.failure, Date.now()) })
  }

  async function block(other: AccountId) {
    const session = getSessionSnap()
    const version = getSessionVersion()
    if (session.kind !== 'signedIn' || blocking.current.has(other) || confirm !== other) return
    const owner = session.actor.account.id
    setConfirm(null)
    blocking.current.add(other)
    setBlocks(old => new Map(old).set(other, { kind: 'submitting' }))
    const result = await new BlockAPI({ other }).send()
    blocking.current.delete(other)
    if (!isAccount(owner, version)) return
    if (result.kind === 'failed' && expireSession(result.failure, owner, version)) return
    setBlocks(old => new Map(old).set(other, result))
    if (result.kind === 'succeeded') refresh()
  }

  return <dialog {...dialog} data-testid="acquaint-picker" aria-labelledby="acquaint-heading"
    className={pixelPanelClass + ' fixed inset-x-0 top-auto bottom-24 mx-auto max-h-[65dvh] w-80 max-w-[calc(100vw-24px)] flex-col bg-panel-solid! p-3 shadow-[5px_5px_0_rgb(0_0_0/0.25)] open:flex backdrop:bg-[rgb(20_32_32/0.2)]'}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header className="flex items-center justify-between gap-4 border-b-2 border-edge/15 pb-2">
      <h2 id="acquaint-heading" className="m-0 text-sm font-bold">附近的人
        {rules && <small className="ml-1 font-normal text-muted">{rules.interactRadius} 格内 · 每次 {rules.acquaintCost} MP</small>}
      </h2>
      <PixelButton onClick={onClose} className="min-h-7! px-2! text-xs!">关闭</PixelButton>
    </header>
    <label className="mt-2 grid gap-1 text-xs text-muted">
      开场白可留空，对方接受后才会尝试发送。
      <input data-testid="acquaint-opening" value={opening} aria-invalid={tooLong}
        placeholder="你好，我也在找人一起自习" onChange={event => setOpening(event.target.value)}
        className="w-full rounded-control border-2 border-edge/30 bg-field px-2 py-1 text-sm text-text placeholder:text-muted/70 focus:border-edge" />
      {tooLong && <span role="alert" className="text-danger">开场白最多 200 字</span>}
    </label>
    {!relations && <p role="status" className="py-2 text-xs text-muted">
      {relationState.kind === 'failed' ? <PixelButton onClick={refresh}>重新加载关系</PixelButton> : '正在核对好友和屏蔽名单…'}
    </p>}
    {!nearby.length && <p className="py-3 text-xs text-muted">互动范围内没有可见且未屏蔽的玩家。</p>}
    <ul className="m-0 min-h-0 list-none overflow-y-auto p-0">
      {nearby.map(({ accountId: id, distance, controller }) => {
        const entry = cards.get(id)
        const card = entry?.kind === 'known' ? entry.card : null
        const name = card?.face.displayName ?? id.slice(0, 8)
        const human = controller.kind === 'Human'
        const attempt = status(id)
        const action = blocks.get(id)
        const { friend, pending, blocked, asked } = contactStatus(id, relations, attempt, now)
        const busy = attempt.kind === 'submitting' || action?.kind === 'submitting'
        const unavailable = !relations || blocked || action?.kind === 'succeeded'
        const note = action?.kind === 'failed' ? socialErrorText(action.failure, now)
          : action?.kind === 'succeeded' ? '已屏蔽'
          : refused?.from === id && !friend ? refused.text
          : asked ? 'TA 想和你搭话。接受不花 MP。'
          : pending && !friend ? '已发出邀请，等待对方回应'
          : attempt.kind === 'failed' ? socialErrorText(attempt.failure, now) : null
        return <li key={id} data-testid="acquaint-target" data-account={id} className="border-b border-line py-2.5 last:border-b-0">
          <div className="flex items-center gap-2">
            {card ? <SpriteFace skinId={card.face.skinId} className="size-9 shrink-0 rounded-[3px] border border-edge/40" />
              : <span aria-hidden className="size-9 shrink-0 rounded-[3px] border border-edge/20 bg-raise" />}
            <span className="min-w-0 truncate text-sm font-bold" title={card ? '@' + card.handle : id}>{name}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted">{distance.toFixed(1)} 格
              <span className={'rounded-[2px] px-1 text-[10px] leading-4 ' + (human ? 'bg-human/15 text-human' : 'bg-agent/20 text-agent')}>
                {human ? '人类' : 'Agent'}
              </span>
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {asked ? <PixelButton data-testid="acquaint-accept" tone="primary" pending={answering(asked)} disabled={busy || unavailable || confirm === id}
              onClick={() => void accept(asked)}>接受搭话</PixelButton> : <PixelButton data-testid="acquaint-send" tone="primary"
              disabled={busy || unavailable || !!friend || pending || tooLong || !rules || confirm === id}
              onClick={() => void greet(id, opening)}>
              {friend ? '已是好友' : pending ? '等待回应' : attempt.kind === 'submitting' ? '发送中…' : '搭话'}
            </PixelButton>}
            <PixelButton data-testid="acquaint-block" className="text-muted!" disabled={busy || unavailable}
              onClick={() => setConfirm(id)}>屏蔽</PixelButton>
          </div>
          {confirm === id && <div className="mt-2 rounded-control border-l-2 border-danger bg-danger/10 p-2 text-xs">
            <p>确认屏蔽{name}？屏蔽会移除好友关系与待处理邀请。</p>
            <div className="mt-2 flex gap-2">
              <PixelButton data-testid="confirm-ok" disabled={busy || unavailable} onClick={() => void block(id)}>确认屏蔽</PixelButton>
              <PixelButton data-testid="confirm-cancel" disabled={busy} onClick={() => setConfirm(null)}>取消</PixelButton>
            </div>
          </div>}
          {note && <p role="status" data-testid="acquaint-status" className="mt-2 break-words text-xs text-muted">{note}</p>}
        </li>
      })}
    </ul>
  </dialog>
}
