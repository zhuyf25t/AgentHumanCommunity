import type { Friendship } from '../../../../apis/social/objects/friends/Friendship'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { PromoteAPI } from '../../../../apis/social/friends/PromoteAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { socialErrorText } from '../../../social/functions/socialText'
import { promotionState } from '../../functions/contacts'
import { useSocialCommand } from '../../hooks/useSocialCommand'

type Props = { friend: Friendship; outgoing: readonly Invitation[]; refresh: () => void }
export function PromoteBanner({friend,outgoing,refresh}: Props): React.JSX.Element | null {
  const {run,state} = useSocialCommand(refresh)
  const status = promotionState(friend,outgoing,Date.now())
  const p = friend.progress
  if (!p || status === 'unavailable') return null
  const ready = status !== 'collecting'
  return <div data-testid="promote-banner" data-ready={ready}
    className={`mx-3 mt-2 grid gap-1.5 rounded-[10px] px-3 py-2 text-xs ${ready ? 'border border-forming/40 bg-forming/10' : 'bg-raise text-muted'}`}>
    <span data-testid="promote-progress">升永久好友　你 {Math.min(p.mine,p.needed)}/{p.needed} · TA {Math.min(p.theirs,p.needed)}/{p.needed}
      {!ready && `（双方各发满 ${p.needed} 条）`}</span>
    {status === 'pending' || state.kind === 'succeeded' ? <span data-testid="promote-pending">已发起永久好友申请，等待对方本人确认。</span>
      : ready && <>
        <span><b>可以成为永久好友了</b> · 需要两人亲手确认</span>
        <PixelButton data-testid="promote-start" className="justify-self-start bg-human! font-bold! text-[#1d1206]!"
          pending={state.kind === 'submitting'} onClick={() => void run(() => new PromoteAPI({to:friend.other}).send())}>发起永久好友申请</PixelButton>
      </>}
    {state.kind === 'failed' && <span role="alert" className="text-danger">{socialErrorText(state.failure,Date.now())}</span>}
  </div>
}
