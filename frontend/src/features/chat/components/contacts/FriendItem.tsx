import { useState } from 'react'
import type { Friendship } from '../../../../apis/social/objects/friends/Friendship'
import { BlockAPI } from '../../../../apis/social/friends/BlockAPI'
import { RemoveFriendAPI } from '../../../../apis/social/friends/RemoveFriendAPI'
import { PromoteAPI } from '../../../../apis/social/friends/PromoteAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { SpriteFace } from '../../../profile/components/SpriteFace'
import { openCard } from '../../../profile/stores/cardDialogStore'
import { useSocial } from '../../../social/socialStore'
import { remainingLabel } from '../../../social/functions/socialText'
import { forgetThread, openThread } from '../../chatStore'
import { promotionState } from '../../functions/contacts'
import { useChatNames } from '../../hooks/useChatNames'
import { useSocialCommand } from '../../hooks/useSocialCommand'
import { ClearConfirm, Confirm, ContactRow, Feedback } from './ContactControls'

type Props = {friend:Friendship;unread:number;nowMs:number;refresh:()=>void}
type FriendMenu = 'closed' | 'options' | 'remove' | 'block' | 'clear'

export function FriendItem({friend,unread,nowMs,refresh}:Props):React.JSX.Element {
  const [menu,setMenu] = useState<FriendMenu>('closed')
  const {other,conversation:id,tier} = friend
  const {relations} = useSocial()
  const {state,run,reset} = useSocialCommand(refresh)
  const {cardOf,nameOf} = useChatNames([])
  const card = cardOf(other)
  const title = nameOf(other)
  const progress = promotionState(friend,relations?.outgoing ?? [],nowMs,relations?.incoming)
  const busy = state.kind === 'submitting'
  function change(next:FriendMenu) { reset(); setMenu(next) }
  function remove(block:boolean) {
    const api = block ? new BlockAPI({other}) : new RemoveFriendAPI({other})
    void run(() => api.send(), () => {forgetThread(id); setMenu('closed')})
  }
  return <ContactRow id={id} kind="friend" title={title} unread={unread} expanded={menu !== 'closed'} busy={busy}
    detail={tier.kind === 'Temporary' ? (progress === 'asked' ? '想和你成为永久好友 · ' : '') + '剩余 '+remainingLabel(tier.expiresAt,nowMs) : card ? '@'+card.handle : '永久好友'}
    toggle={() => change(menu==='closed'?'options':'closed')}
    face={<button type="button" title="看名片" aria-label={title+' 的名片'} onClick={() => openCard(other)}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-raise text-human hover:ring-1 hover:ring-human">
      {card ? <SpriteFace skinId={card.face.skinId} className="h-9 w-9 rounded-control" /> : Array.from(title)[0]}
    </button>}>
    {menu === 'options' && <>
      {progress === 'asked' ? <PixelButton data-testid="contact-asked" tone="primary" onClick={() => openThread(id,'contacts')}>去回应永久好友申请</PixelButton> :
        progress === 'pending' || state.kind === 'succeeded' ? <p className="text-muted">等待对方本人确认</p> :
        progress === 'collecting' ? <p className="text-muted">{friend.progress ? `双方各发满 ${friend.progress.needed} 条后可升永久好友` : '正在同步聊天进度'}</p> :
          progress === 'ready' && <PixelButton pending={busy} onClick={() => void run(() => new PromoteAPI({to:other}).send())}>申请成为永久好友</PixelButton>}
      <div className="flex flex-wrap gap-1">
        <PixelButton disabled={busy} onClick={() => change('clear')}>清空记录</PixelButton>
        <PixelButton disabled={busy} onClick={() => change('remove')}>删除好友</PixelButton>
        <PixelButton disabled={busy} onClick={() => change('block')}>屏蔽</PixelButton>
      </div>
    </>}
    {menu === 'clear' && <ClearConfirm id={id} refresh={refresh} onCancel={() => change('closed')} />}
    {menu === 'remove' && <Confirm state={state} action="确认删除" onConfirm={() => remove(false)} onCancel={() => change('closed')}>
      删除好友后，双方都无法再查看这段私聊。
    </Confirm>}
    {menu === 'block' && <Confirm state={state} action="确认屏蔽" onConfirm={() => remove(true)} onCancel={() => change('closed')}>
      屏蔽会解除好友关系、撤销双方邀请，双方都无法再查看这段私聊。
    </Confirm>}
    <Feedback state={state} />
  </ContactRow>
}
