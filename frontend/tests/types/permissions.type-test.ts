import type {LiveWorld} from '../../src/features/world/objects/LiveWorld'
import type {WorldControl} from '../../src/pages/WorldPage/objects/WorldControl'
import type {LiveOptions} from '../../src/features/world/stores/liveWorldStore'
import type {WorldSender} from '../../src/apis/realtime/WorldSender'
import type {WsHandle} from '../../src/apis/realtime/WsHandle'
import {useWorldConnection} from '../../src/features/world/hooks/useWorldConnection'
import { type PilotLeaseId } from '../../src/apis/realtime/objects/PilotLeaseId'
import { type WalkSeq } from '../../src/apis/world/objects/movement/WalkSeq'

// 仅由 tsc 检验，错误用例均在未调用的函数里。
export function usePermissionExamples(
  live: Extract<LiveWorld,{lease:PilotLeaseId}>,
  options: LiveOptions, seq: WalkSeq, sender: WorldSender, handle: WsHandle
) {
  const home = useWorldConnection({...options,view:'home'})
  // @ts-expect-error 观察者不能请求接管
  home.takeOver()
  // @ts-expect-error 观察者不能步行
  home.walk('N')
  // @ts-expect-error 只有非活跃状态才能进入 lost
  const lost: LiveWorld = {...live,connection:{kind:'lost',retryInMs:10},resolvedThrough:seq}
  // @ts-expect-error Pilot 必须带租约
  const missing: LiveWorld = {...live,lease:null}
  // @ts-expect-error Monitor 不可保留凭证
  const monitor: LiveWorld = {...live,connection:{kind:'live',view:'world',role:'Monitor'}}
  // @ts-expect-error Monitor 不能移动
  const moving: WorldControl = {role:'Monitor',delegation:'Human',avatar:null,away:false,canMove:true,canTravel:true}
  // @ts-expect-error 尚未收到角色快照不能移动
  const early: WorldControl = {role:'Pilot',delegation:'Human',avatar:null,away:false,canMove:true,canTravel:true}
  if (sender.kind === 'occupied') {
    sender.takeOver()
    // @ts-expect-error 被占用窗口不能移动
    sender.stop()
  }
  if (sender.kind === 'pilot') {
    sender.walk('E')
    // @ts-expect-error Pilot 无需接管
    sender.takeOver()
  }
  if (handle.view === 'home') {
    // @ts-expect-error 主页传输没有发帧入口
    handle.send({kind:'TakeOver'})
  }
  return [lost, missing, monitor, moving, early]
}
