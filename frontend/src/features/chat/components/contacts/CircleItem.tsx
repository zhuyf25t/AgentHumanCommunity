import { useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import { CircleRenameRequestSchema } from '../../../../apis/social/objects/apiTypes/circles/CircleRenameRequest'
import { SaveAsGroupRequestSchema } from '../../../../apis/social/objects/apiTypes/groups/SaveAsGroupRequest'
import { RenameCircleAPI } from '../../../../apis/social/circles/RenameCircleAPI'
import { SetOpennessAPI } from '../../../../apis/social/circles/SetOpennessAPI'
import { LeaveCircleAPI } from '../../../../apis/social/circles/LeaveCircleAPI'
import { SaveAsGroupAPI } from '../../../../apis/social/groups/SaveAsGroupAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { phaseLabel, nameError } from '../../../social/functions/circlePhase'
import { updateSocial } from '../../../social/socialStore'
import { forgetThread, getChatSnap, openThread } from '../../chatStore'
import { useSocialCommand } from '../../hooks/useSocialCommand'
import { ClearConfirm, Confirm, ContactRow, Feedback } from './ContactControls'

type Props = {me: AccountId;circle:Circle;unread:number;nowMs:number;refresh:()=>void}
type CircleMenu = 'closed' | 'options' | 'rename' | 'saveGroup' | 'clear' | 'leave'

export function CircleItem({me,circle,unread,nowMs,refresh}:Props):React.JSX.Element {
  const {state,run,reset} = useSocialCommand(refresh)
  const [menu,setMenu] = useState<CircleMenu>('closed')
  const [name,setName] = useState<string>(circle.name)
  const {conversation:id, phase, members} = circle
  const member = members.includes(me)
  const owner = member && circle.creator === me
  const active = member && phase.kind !== 'Dissolved'
  const settled = phase.kind === 'Settled'
  const busy = state.kind === 'submitting'
  function change(next: CircleMenu) { reset(); setName(circle.name); setMenu(next) }
  const error = nameError(name)
  const save = menu === 'saveGroup'
  function submit() {
    if (error || !owner || !active) return
    const input = {circle:circle.id,name:name.trim()}
    if (save && settled) {
      void run(() => new SaveAsGroupAPI(SaveAsGroupRequestSchema.parse(input)).send(),
        group => {
          setMenu('closed')
          if (group.phase.kind !== 'Voting') return
          updateSocial(s => {
            const {relations} = s
            if (relations.kind !== 'ready' || relations.data.groups.some(g => g.id === group.id)) return s
            const groups = [...relations.data.groups, group]
            return {...s, revision:s.revision + 1, relations:{kind:'ready',data:{...relations.data,groups}}}
          })
          const panel = getChatSnap()
          if (panel.view === 'contacts' && panel.expanded && !panel.global && (!panel.open || panel.open === id))
            openThread(group.conversation,'contacts')
        })
    } else if (menu === 'rename') {
      void run(() => new RenameCircleAPI(CircleRenameRequestSchema.parse(input)).send(), () => setMenu('closed'))
    }
  }
  const detail = `${phaseLabel(phase,nowMs)} · 在册 ${members.length} 人${owner ? ' · 你是圈主' : ''}`
  return <ContactRow id={id} title={circle.name} kind="circle" detail={detail} unread={unread}
    busy={busy} expanded={menu !== 'closed'} {...(active ? {toggle:() => change(menu === 'closed'?'options':'closed')} : {})}>
    {active && menu === 'options' && <div className="flex flex-wrap gap-1">
      {owner && <PixelButton disabled={busy} onClick={() => change('rename')}>改名</PixelButton>}
      {owner && settled && <>
        <PixelButton pending={busy} onClick={() => void run(() => new SetOpennessAPI({
          circle:circle.id, openness:phase.openness === 'Open' ? 'Closed' : 'Open'
        }).send(), () => setMenu('closed'))}>{phase.openness === 'Open' ? '关闭自由入圈' : '开放入圈'}</PixelButton>
        <PixelButton disabled={busy} onClick={() => change('saveGroup')}>保存为永久群</PixelButton>
      </>}
      <PixelButton disabled={busy} onClick={() => change('clear')}>清空记录</PixelButton>
      <PixelButton disabled={busy} onClick={() => change('leave')}>离开圈</PixelButton>
    </div>}
    {active && owner && (menu === 'rename' || (save && settled)) &&
      <form className="grid gap-2 rounded-control bg-ground/60 p-2" onSubmit={event => {event.preventDefault(); submit()}}>
        {save && <p>原圈保留。你将先加入新群并计一票，其他成员各自表决。24 小时内需至少 3 人同意。</p>}
        <input aria-label={save?'群名':'圈名'} value={name} disabled={busy} onChange={e => setName(e.target.value)}
          className="min-w-0 rounded-control border-2 border-edge/30 bg-field px-2 py-1.5 text-sm" />
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex gap-1">
          <PixelButton type="submit" pending={busy} disabled={!!error}>{save?'发起表决':'确认改名'}</PixelButton>
          <PixelButton disabled={busy} onClick={() => change('closed')}>取消</PixelButton>
        </div>
      </form>}
    {active && menu === 'clear' && <ClearConfirm id={id} refresh={refresh} onCancel={() => change('closed')} />}
    {active && menu === 'leave' && <Confirm state={state} action="确认离开" onCancel={() => change('closed')}
      onConfirm={() => void run(() => new LeaveCircleAPI({circle:circle.id}).send(), () => forgetThread(id))}>
      离开圈后，你将无法再查看这段圈聊。
    </Confirm>}
    <Feedback state={state} />
  </ContactRow>
}
