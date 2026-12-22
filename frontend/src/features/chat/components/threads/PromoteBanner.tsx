import { useState } from 'react'
import type { Friendship } from '../../../../apis/social/objects/friends/Friendship'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { PromoteAPI } from '../../../../apis/social/friends/PromoteAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { socialErrorText } from '../../../social/functions/socialText'
import { useInvitationReply } from '../../../social/hooks/useInvitationReply'
import { promotionFrom, promotionState } from '../../functions/contacts'
import { useSocialCommand } from '../../hooks/useSocialCommand'

type Props = { friend: Friendship; outgoing: readonly Invitation[]; incoming: readonly Invitation[]; refresh: () => void }
export function PromoteBanner({friend,outgoing,incoming,refresh}: Props): React.JSX.Element | null {
  const {run,state} = useSocialCommand(refresh)
  const {pending,reply} = useInvitationReply(refresh)
  const status = promotionState(friend,outgoing,Date.now(),incoming)
  const asked = promotionFrom(friend,incoming,Date.now())
  const [refused,setRefused] = useState('')
  async function answer(invite: Invitation, accept: boolean) {
    const result = await reply(invite,accept)
    setRefused(result?.kind === 'failed' ? socialErrorText(result.failure,Date.now()) : '')
  }
  const p = friend.progress
  if (!p || status === 'unavailable') return null
  const ready = status !== 'collecting'
  return <div data-testid="promote-banner" data-ready={ready}
    className={`mx-3 mt-2 grid gap-1.5 rounded-control px-3 py-2 text-xs ${ready ? 'border border-forming/40 bg-forming/10' : 'bg-raise text-muted'}`}>
    <span data-testid="promote-progress">升永久好友　你 {Math.min(p.mine,p.needed)}/{p.needed} · TA {Math.min(p.theirs,p.needed)}/{p.needed}
      {!ready && `（双方各发满 ${p.needed} 条）`}</span>
    {asked ? <>
      <span><b>TA 想和你成为永久好友</b> · 你答应就成了</span>
      <span className="flex gap-1.5">
        <PixelButton data-testid="promote-accept" tone="primary" pending={pending(asked)} onClick={() => void answer(asked,true)}>答应</PixelButton>
        <PixelButton data-testid="promote-decline" disabled={pending(asked)} onClick={() => void answer(asked,false)}>暂不</PixelButton>
      </span>
    </> : status === 'pending' || state.kind === 'succeeded' ? <span data-testid="promote-pending">已发起永久好友申请，等待对方本人确认。</span>
      : ready && <>
        <span><b>可以成为永久好友了</b> · 需要两人亲手确认</span>
        <PixelButton data-testid="promote-start" tone="primary" className="justify-self-start"
          pending={state.kind === 'submitting'} onClick={() => void run(() => new PromoteAPI({to:friend.other}).send())}>发起永久好友申请</PixelButton>
      </>}
    {refused && <span role="alert" className="text-danger">{refused}</span>}
    {state.kind === 'failed' && <span role="alert" className="text-danger">{socialErrorText(state.failure,Date.now())}</span>}
  </div>
}
