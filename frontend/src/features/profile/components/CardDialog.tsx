import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { SkinIdSchema } from '../../../apis/profile/objects/skins/SkinId'
import type { Relations } from '../../../apis/social/objects/apiTypes/Relations'
import { getSessionVersion, isAccount, useSession } from '../../../app/session/sessionStore'
import { PixelButton } from '../../../components/ui/PixelButton'
import { pixelPanelClass } from '../../../components/ui/PixelPanel'
import { getChatSnap, openThread, useChat } from '../../chat/chatStore'
import { getSocialSnap, useSocial } from '../../social/socialStore'
import { closeCard, useCardDialog } from '../stores/cardDialogStore'
import { useCards } from '../stores/cardStore'
import { usePlayerNames } from '../usePlayerNames'
import { AboutBlock, CampusLine } from './CampusBadges'
import { AvatarTile } from './AvatarTile'

const defaultSkin = SkinIdSchema.parse('default')

export function CardDialogHost(): React.JSX.Element | null {
  const selected = useCardDialog()
  return selected ? <CardDialog key={selected} accountId={selected} /> : null
}

function cardRelation(
  owner: AccountId, target: AccountId, relations: Relations, nowMs: number
): {
  label: '本人' | '已屏蔽' | '永久好友' | '临时好友' | '陌生'
  conversation: ConversationId | null
} {
  if (owner === target) return { label: '本人', conversation: null }
  if (relations.blocked.includes(target)) return { label: '已屏蔽', conversation: null }
  const friend = relations.friends.find(item => item.other === target)
  if (friend?.tier.kind === 'Permanent') return { label: '永久好友', conversation: friend.conversation }
  if (friend && Date.parse(friend.tier.expiresAt) > nowMs) {
    return { label: '临时好友', conversation: friend.conversation }
  }
  return { label: '陌生', conversation: null }
}

function CardDialog({ accountId }: { accountId: AccountId }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const session = useSession()
  const version = getSessionVersion()
  const me = session.kind === 'signedIn' ? session.actor.account.id : null
  usePlayerNames([accountId])
  const entry = useCards().get(accountId)
  const card = entry?.kind === 'known' ? entry.card : null
  const { relations, relationState } = useSocial()
  const { open } = useChat()
  const [now, setNow] = useState(Date.now)
  const relation = me && relations ? cardRelation(me, accountId, relations, now) : null
  const tier = relations?.friends.find(friend => friend.other === accountId)?.tier
  const expires = tier?.kind === 'Temporary' ? Date.parse(tier.expiresAt) : null

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])
  useEffect(() => {
    if (expires === null || expires <= now) return
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, expires - Date.now())))
    return () => window.clearTimeout(id)
  }, [expires, now])

  function chat() {
    const latest = getSocialSnap().relations
    if (!me || !isAccount(me, version) || latest.kind !== 'ready' || !dialog.current?.open) return
    const { conversation } = cardRelation(me, accountId, latest.data, Date.now())
    if (!conversation || conversation !== relation?.conversation || conversation === getChatSnap().open) return
    openThread(conversation)
    closeCard()
  }

  return (
    <dialog ref={dialog} data-testid="card-dialog" data-account={accountId} aria-label="名片"
      className={pixelPanelClass + ' fixed inset-0 m-auto h-fit max-h-[90dvh] w-[320px] max-w-[calc(100vw-2rem)] overflow-auto bg-panel-solid! p-4 text-sm shadow-[5px_5px_0_rgb(0_0_0/0.25)]! backdrop:bg-[rgb(20_32_32/0.55)]'}
      onCancel={event => { event.preventDefault(); closeCard() }}
      onClick={event => { if (event.target === event.currentTarget) closeCard() }}>
      <div className="grid gap-2.5">
        <header className="flex items-end gap-3">
          <AvatarTile skinId={card?.face.skinId ?? defaultSkin} size="lg" label="名片头像" />
          <div className="grid min-w-0 gap-0.5 pb-1">
            <h2 className="m-0 text-lg leading-tight font-bold [overflow-wrap:anywhere]">
              {card?.face.displayName ?? (entry?.kind === 'unknown' ? accountId.slice(0, 8) : '正在读取名片…')}
            </h2>
            {card && <p className="m-0 text-xs text-muted">@{card.handle}</p>}
            {card && <CampusLine face={card.face} />}
          </div>
        </header>
        {entry?.kind === 'unknown' && (
          <p role="alert" className="m-0 text-xs text-danger">暂时无法读取名片，稍后自动重试。</p>
        )}
        {card && (card.face.bio
          ? <p className="m-0 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{card.face.bio}</p>
          : <p className="m-0 text-[13px] text-muted">TA 还没有写简介。</p>)}
        {card && <AboutBlock about={card.face.about} />}
        <div className="flex flex-wrap gap-1">
          {card?.face.tags.map(tag => <span key={tag} className="rounded-[3px] border border-edge/20 bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
          <span data-testid="card-dialog-tie" className="rounded-[3px] border border-edge/40 bg-gold/25 px-1.5 text-xs font-bold text-edge">
            {relation?.label ?? (relationState.kind === 'failed' ? '关系读取失败' : '正在核对关系…')}
          </span>
        </div>
        <div className="mt-1 flex justify-end gap-1.5">
          {relation?.conversation && relation.conversation !== open && (
            <PixelButton data-testid="card-dialog-chat" tone="primary"
              onClick={chat}>私聊</PixelButton>
          )}
          <PixelButton data-testid="card-dialog-close" autoFocus onClick={closeCard}>关闭</PixelButton>
        </div>
      </div>
    </dialog>
  )
}
