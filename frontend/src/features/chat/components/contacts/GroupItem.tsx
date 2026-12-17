import { useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Group } from '../../../../apis/social/objects/groups/Group'
import { LeaveGroupAPI } from '../../../../apis/social/groups/LeaveGroupAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { remainingLabel } from '../../../social/functions/socialText'
import { forgetThread } from '../../chatStore'
import { useSocialCommand } from '../../hooks/useSocialCommand'
import { ClearConfirm, Confirm, ContactRow, Feedback } from './ContactControls'

type Props = { me:AccountId;group:Group;unread:number;refresh:()=>void }
type GroupMenu = 'closed' | 'options' | 'clear' | 'leave'

export function GroupItem({me,group,unread,refresh}:Props): React.JSX.Element {
  const [menu,setMenu] = useState<GroupMenu>('closed')
  const {state,run,reset} = useSocialCommand(refresh)
  const {conversation:id, phase, members, owner} = group
  const dissolved = phase.kind === 'Dissolved'
  const voting = phase.kind === 'Voting'
  const member = members.includes(me)
  const detail = voting ? `表决中 · ${members.length}/${phase.needed} 人 · ${remainingLabel(phase.deadline,Date.now())}` :
    dissolved ? '已解散 · 留存记录' : `${members.length} 人${owner === me ? ' · 你是群主' : ''}`
  function change(next:GroupMenu) { reset(); setMenu(next) }
  const controls = member && !voting
  return <ContactRow id={id} kind="group" title={group.name} detail={detail} unread={phase.kind === 'Active' ? unread : 0}
    expanded={menu !== 'closed'} busy={state.kind === 'submitting'}
    {...(controls ? {toggle:() => change(menu==='closed'?'options':'closed')} : {})}>
    {controls && menu === 'options' && <div className="flex gap-1">
      {!dissolved && <PixelButton onClick={() => change('clear')}>清空记录</PixelButton>}
      <PixelButton onClick={() => change('leave')}>{dissolved ? '删除留存记录' : '退出群聊'}</PixelButton>
    </div>}
    {controls && menu === 'clear' && !dissolved && <ClearConfirm id={id} refresh={refresh} onCancel={() => change('closed')} />}
    {controls && menu === 'leave' && <Confirm state={state} action={dissolved ? '确认删除' : '确认退出'}
      onCancel={() => change('closed')} onConfirm={() => void run(() => new LeaveGroupAPI({group:group.id}).send(), () => forgetThread(id))}>
      {dissolved ? '删除后你将无法再查看记录，其他留存成员不受影响。' :
        <>退出后你将无法再查看本群消息。
          {members.filter(m => m !== me).length < 3 ? '剩余成员不足 3 人，群将解散，其余成员仍可查阅记录。' :
            owner === me && '群主由服务器按加入先后转交。'}</>}
    </Confirm>}
    <Feedback state={state} />
  </ContactRow>
}
