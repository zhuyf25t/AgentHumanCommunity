import type { ReactNode } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { describeFailure } from '../../../../platform/http/describeFailure'
import { usePlayerNames } from '../../../profile/usePlayerNames'
import { useSocial } from '../../../social/socialStore'
import { useWorldInfo } from '../../../world/stores/worldStore'
import { orderedFriends } from '../../functions/contacts'
import { useNow } from '../../hooks/useNow'
import { CircleItem } from './CircleItem'
import { FriendItem } from './FriendItem'
import { GroupItem } from './GroupItem'

function Section({title,hint,rows}:{title:string;hint:string;rows:readonly ReactNode[]}) {
  return <section className="grid gap-1 py-2">
    <h3 className="px-2 text-xs font-medium tracking-wide text-muted">{title} · {rows.length}</h3>
    {rows.length ? <ul>{rows}</ul> : <p className="px-2 py-1.5 text-xs text-muted">{hint}</p>}
  </section>
}

type Props = { me:AccountId; refresh:()=>void }
export function Contacts({me,refresh}: Props): React.JSX.Element {
  const {relations,relationState,inbox} = useSocial()
  const needed = useWorldInfo()?.rules.promoteMinMessagesEach
  const clock = !!relations && (
    relations.friends.some(f => f.tier.kind === 'Temporary' && Date.parse(f.tier.expiresAt) > Date.now()) ||
    relations.circles.some(c => (c.phase.kind === 'Proposed' && Date.parse(c.phase.expiresAt) > Date.now()) ||
      (c.phase.kind === 'Forming' && Date.parse(c.phase.deadline) > Date.now())) ||
    relations.groups.some(g => g.phase.kind === 'Voting' && Date.parse(g.phase.deadline) > Date.now()))
  const now = useNow(clock)
  const friends = orderedFriends(relations?.friends ?? [], now)
  usePlayerNames(friends.map(f => f.other))
  const unread = new Map(inbox.map(i => [i.conversation,i.unread]))
  const groups = [...relations?.groups ?? []].sort((a,b) => a.name.localeCompare(b.name,'zh-CN') || a.id.localeCompare(b.id))
  const rows = (tier:'Temporary'|'Permanent') => friends.filter(f => f.tier.kind === tier).map(friend =>
    <FriendItem key={friend.conversation} friend={friend} unread={unread.get(friend.conversation) ?? 0} nowMs={now} refresh={refresh} />)
  return <div data-testid="chat-contacts-view" className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line px-2 text-sm">
    {relationState.kind === 'failed' ? <p role="alert" className="p-3 text-danger">{describeFailure(relationState.failure)} <PixelButton onClick={refresh}>重试</PixelButton></p> :
      relationState.kind === 'loading' || relationState.kind === 'idle' ? <p role="status" className="p-4 text-muted">正在读取通讯录…</p> :
      <>
        <Section title="临时好友" rows={rows('Temporary')} hint="走近其他玩家，点「搭话」认识新朋友。" />
        <Section title="永久好友" rows={rows('Permanent')} hint={`和临时好友${needed ? '各说满 '+needed+' 句' : '多聊几句'}，就能申请升为永久好友。`} />
        <Section title="圈" hint="走到几个人中间画个圈，身边的人会自动收到邀请。" rows={(relations?.circles ?? []).map(circle =>
          <CircleItem key={circle.conversation+circle.phase.kind+circle.creator} me={me} circle={circle} nowMs={now}
            unread={unread.get(circle.conversation) ?? 0} refresh={refresh} />)} />
        <Section title="永久群" hint="黄圈的创建者可以发起保存为永久群的表决。" rows={groups.map(group =>
          <GroupItem key={group.conversation+group.phase.kind+group.owner} me={me} group={group}
            unread={unread.get(group.conversation) ?? 0} refresh={refresh} />)} />
      </>}
  </div>
}
