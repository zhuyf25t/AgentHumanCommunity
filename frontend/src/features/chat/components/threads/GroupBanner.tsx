import { useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Relations } from '../../../../apis/social/objects/apiTypes/Relations'
import type { Group } from '../../../../apis/social/objects/groups/Group'
import { InviteGroupAPI } from '../../../../apis/social/groups/InviteGroupAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { pendingInvites } from '../../../social/functions/invitation'
import { remainingLabel, socialErrorText } from '../../../social/functions/socialText'
import { showDockView } from '../../chatStore'
import { useChatNames } from '../../hooks/useChatNames'
import { useNow } from '../../hooks/useNow'
import { useSocialCommand } from '../../hooks/useSocialCommand'

type Props = { me: AccountId; group: Group; relations: Relations; refresh: () => void }

export function GroupBanner(props: Props): React.JSX.Element | null {
  const {group, me} = props
  const now = useNow(group.phase.kind === 'Voting' && Date.parse(group.phase.deadline) > Date.now())
  if (group.phase.kind === 'Voting') {
    return <div data-testid="group-voting" className="mx-3 mt-2 rounded-control border border-settled/40 bg-settled/10 px-3 py-2 text-xs">
      <b>永久群表决中</b> · 已有 {group.members.length} 人同意，需要 {group.phase.needed} 人 · {remainingLabel(group.phase.deadline, now)}
      <button type="button" className="ml-2 underline" onClick={() => showDockView('requests')}>前往请求页亲自表决</button>
    </div>
  }
  if (group.phase.kind !== 'Active' || me !== group.owner || !group.members.includes(me)) return null
  return <OwnerInvite key={me+group.id} {...props} />
}

function OwnerInvite({group,relations,refresh}: Props) {
  const [picking,setPicking] = useState(false)
  const [invited,setInvited] = useState<AccountId | null>(null)
  const {run,state} = useSocialCommand(refresh)
  const candidates = relations.friends.filter(f => f.tier.kind === 'Permanent' &&
    !relations.blocked.includes(f.other) && !group.members.includes(f.other)).map(f => f.other)
  const {nameOf} = useChatNames(picking ? candidates : [])
  const waiting = new Set(pendingInvites(relations.outgoing, Date.now())
    .filter(i => i.subject.kind === 'ToGroup' && i.subject.group === group.id).map(i => i.to))
  return <div data-testid="group-owner" className="mx-3 mt-2 grid gap-1.5 text-xs">
    {group.members.length >= 50 ? <p className="text-muted">群成员已达 50 人上限</p> : picking ?
      <div className="grid max-h-44 gap-1 overflow-y-auto rounded-control bg-raise p-2">
        {!candidates.length && <span className="text-muted">没有可以邀请的永久好友。</span>}
        {candidates.map(to => <PixelButton key={to} data-testid="group-invite-pick" className="justify-start!"
          disabled={waiting.has(to) || state.kind === 'submitting'}
          onClick={() => void run(() => new InviteGroupAPI({group:group.id,to}).send(), () => {
            setPicking(false)
            setInvited(to)
          })}>{nameOf(to)}{waiting.has(to) && ' · 等待本人确认'}</PixelButton>)}
        <PixelButton disabled={state.kind === 'submitting'} onClick={() => setPicking(false)}>取消</PixelButton>
      </div> : <PixelButton data-testid="group-invite" className="justify-self-start" onClick={() => setPicking(true)}>邀请永久好友进群</PixelButton>}
    {invited && candidates.includes(invited) && state.kind === 'succeeded' && <p role="status">已邀请 {nameOf(invited)}，等待对方本人确认。</p>}
    {state.kind === 'failed' && <p role="alert" className="text-danger">{socialErrorText(state.failure,Date.now())}</p>}
  </div>
}
