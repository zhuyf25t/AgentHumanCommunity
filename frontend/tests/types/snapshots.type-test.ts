import type { LiveWorld } from '../../src/features/world/objects/LiveWorld'
import type { WorldRevision } from '../../src/apis/world/objects/WorldRevision'
import type { Tile } from '../../src/apis/world/objects/Tile'
import type { Pos } from '../../src/pages/WorldPage/objects/map/Pos'
import type { TravelSelection } from '../../src/pages/WorldPage/objects/TravelState'
import type { PilotLeaseId } from '../../src/apis/realtime/objects/PilotLeaseId'
import type { ReadRequest } from '../../src/apis/chat/objects/apiTypes/ReadRequest'
import type { ClearRequest } from '../../src/apis/chat/objects/apiTypes/ClearRequest'
import type { SaveAsGroupRequest } from '../../src/apis/social/objects/apiTypes/groups/SaveAsGroupRequest'
import type { CircleRenameRequest } from '../../src/apis/social/objects/apiTypes/circles/CircleRenameRequest'
import type { MoveToRequest } from '../../src/apis/world/objects/apiTypes/movement/MoveToRequest'
import type { TeleportRequest } from '../../src/apis/world/objects/apiTypes/movement/TeleportRequest'
import { sendRequest } from '../../src/platform/http/sendRequest'

export function verifySnapshot(
  live: LiveWorld, revision: WorldRevision, selected: TravelSelection, point: Pos
) {
  if (live.gate && live.self) {
    // @ts-expect-error 操控版本只能由服务端事件更新
    live.gate.presence.revision = revision
    // @ts-expect-error 在场权限不能从另一处订阅修改
    live.gate.presence.delegation = 'Human'
    // @ts-expect-error 不能改写本人控制者
    live.self.avatar.controller = {kind:'Human'}
    // @ts-expect-error 不能改写已确认格
    live.self.avatar.tile.x = 5
    // @ts-expect-error 名单不可从订阅侧增删
    live.others.clear()
    for (const other of live.others.values()) {
      // @ts-expect-error 名单中其他人的朝向也只读
      other.facing = 'E'
    }
  }
  // @ts-expect-error 连续画面坐标必须先转换为格子
  const rejected: Tile = point
  if (selected.target.kind === 'teleport') {
    // @ts-expect-error 已选传送目标不能原地篡改
    selected.target.target.x = 10
    // @ts-expect-error 已选操作的判别字段不可改写
    selected.target = { kind: 'leave' }
  }
}

export function operationIntents(
  lease: PilotLeaseId, read: ReadRequest, clear: ClearRequest, save: SaveAsGroupRequest,
  rename: CircleRenameRequest, move: MoveToRequest, teleport: TeleportRequest
) {
  void sendRequest({ operation: 'ClearHistory', input: clear })
  void sendRequest({ operation: 'SaveAsGroup', input: save })
  void sendRequest({ operation: 'Teleport', input: teleport, lease })
  // @ts-expect-error 标记已读不能变成清空记录
  void sendRequest({ operation: 'ClearHistory', input: read })
  // @ts-expect-error 清空记录不能变成标记已读
  void sendRequest({ operation: 'MarkRead', input: clear })
  // @ts-expect-error 改名不能变成存群
  void sendRequest({ operation: 'SaveAsGroup', input: rename })
  // @ts-expect-error 存群不能变成改名
  void sendRequest({ operation: 'RenameCircle', input: save })
  // @ts-expect-error 步行目标不能变成传送
  void sendRequest({ operation: 'Teleport', input: move, lease })
  // @ts-expect-error 传送不能变成步行
  void sendRequest({ operation: 'MoveTo', input: teleport, lease })
  // @ts-expect-error 只有构造器验证过意图的请求可以提交
  void sendRequest({ operation: 'Teleport', input: {target:move.target, expected:move.expected}, lease })
}
