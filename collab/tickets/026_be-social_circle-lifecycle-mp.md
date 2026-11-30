# 026 · 圈的完整生命周期、圈聊权限与 MP 扣费（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | be-social（含 world 的 `spend`、chat 的扣费钩子） |
| 依赖 | **025 DONE**（[r1](../reviews/025_r1.md)，T = `6031fed`）（`SocialApi`、`SocialTables`、`ConversationAccess` 的真实实现、契约串行）；019（`KeyedLocks`、按账号加锁的 `WorldApi`）；005（`Vitals.spend`、`Vitals.regenMp`）；001（表 `circles`、`circle_members`、`invitations`）；000（`Circle`、`CirclePhase`、`Openness`、`InvitationSubject.ToCircle`、`ChannelName`） |
| 版本 | v1（2026-11-30） |

## 1. 目标

玩家可以在脚下画一个圈（消耗 MP），圈内的人收到邀请；圈按 README §2.5 的状态机从虚线绿圈（Proposed）经绿圈（Forming）凝固为黄圈（Settled），或者消散（Dissolved），由后台定时检查推进。圈聊只有人在圈内的成员能发言。同时把 MP 扣费接入三种社交行为：画圈、搭话、发消息。

实时推送（圈变化、邀请、新消息与 MP 变化推给浏览器）**不在本工单**（看板提案 026b）；前端在此之前用轮询，因此本工单同时提供"附近的圈"查询（§2.7）。

## 2. 背景与已定规则

README §2.3（MP）、§2.5（圈的生命周期图与文字）、§7.5、§8.3（内部接口 `spend`）、§8.4（圈的端点）；D-005（Proposed 阶段）；025 评审 §3（**先提交社交事务，再写系统消息**）。

### 2.1 MP 扣费

- 新增 `WorldApi.spend(account, cost)`：在该账号的世界锁内先按 `Vitals.regenMp` 结算恢复，再 `Vitals.spend`；成功返回新的 `SelfStatus`。不在世界中 → `Conflict("notInWorld")`；不足 → `NotEnoughMp(required, current)`，状态不变。
- 扣费时机：**所有校验通过之后、写库之前**扣一次。校验失败、幂等重放、被判冲突的请求都不扣费。扣费成功而随后的数据库写入失败时 MP 不退（回执说明）。
- 搭话 `acquaintCost`（8）：`acquaint` 在屏蔽、距离、好友、未决邀请检查都通过后扣费。`promote`、`respond`、`remove`、`block`、`unblock` 不扣费。
- 发消息 `messageCost`（1）：`ChatApi.send` 只在确定要插入新消息时（即 025 的"准备插入"探针处、取时钟之前）调用新增的 `ConversationAccess.charge`；返回 `Left` 时整个事务回滚、不写消息、返回该错误。同键重放不扣费；系统消息不扣费。私聊与圈聊同样扣费。
- 画圈 `circleCreateCost`（15）：见 2.2。

### 2.2 画圈 `createCircle(name, key)`

- 创建者必须在世界中。圆心 `center = 创建者当前位置.tile`，半径 `circleRadius`（4.0），距离一律为 `Pos.distanceTo(center.center)`（欧几里得）。
- 幂等：同一创建者同一键再次请求 → 返回同一个圈（任何阶段），不再扣费。整个创建在创建者的账号锁内执行（025 的 `KeyedLocks`），并由 V2 迁移的唯一索引兜底。
- 顺序：校验 → 扣 15 MP → `chat.createConversation(Circle)` → **一个社交事务**：插入圈（`Proposed(expiresAt = now + inviteTtlSec)`）、创建者成为成员、给此刻在圈内（距离 ≤ 4.0）且与创建者之间没有任何方向屏蔽的其他在线玩家各发一条 `ToCircle(circle)` 邀请（`from = 创建者`，`expiresAt = now + inviteTtlSec`）→ 事务提交后写系统消息 `"<handle> 画了一个圈「<name>」"`。
- 圈内没有其他人也可以画（只是没人能接受，60 秒后消散）。

### 2.3 回应、加入、离开、改名、开放

- **`respondCircle(circle, accept)`**：须有一条发给自己、未过期的 `ToCircle(circle)` 邀请，否则 `NotFound("invitation")`。接受：成为成员、删除该邀请；若圈是 `Proposed` → 变为 `Forming(deadline = now + formingSec)`；`Forming` / `Settled` 时只加入成员。系统消息 `"<handle> 加入了圈"`。拒绝：只删除邀请。接受**不要求**此刻人在圈内（见"需裁定"5）。返回圈的最新状态。
- **`joinCircle(circle)`**：只对 `Settled(Open)` 开放，否则 `Forbidden("circleClosed")`；须在世界中（`Conflict("notInWorld")`）且在圈内（`OutOfRange(4.0)`）；已是成员 → `Conflict("alreadyMember")`。系统消息同上。
- **`leaveCircle(circle)`**：非成员 → `Conflict("notMember")`。离开即失去该圈会话的读写权限。系统消息 `"<handle> 离开了圈"`。成员减到 0 → 立即 `Dissolved`。
- **`renameCircle(circle, name)`**：只有创建者（`Forbidden("notCreator")`），`Dissolved` 时 `Conflict("circleDissolved")`。系统消息 `"<handle> 把圈改名为「<name>」"`。
- **`setOpenness(circle, openness)`**：只有创建者，只在 `Settled` 阶段（否则 `Conflict("notSettled")`）。系统消息 `"圈已设为开放"` / `"圈已设为不开放"`。
- 圈不存在 → `NotFound("circle")`。

### 2.4 状态推进 `sweepCircles`（后台每秒一次）

`Main` 用与 `Gateway.tasks` 相同的方式每 `SocialApi.sweepInterval`（1 秒）调用一次 `sweepCircles`；测试直接调用并控制时钟。一次 sweep 读一次 `world.avatars`，逐个检查未消散的圈。"圈内人数" = 圈的成员中此刻在世界里、且距圆心 ≤ `circleRadius` 的人数（创建者算在内）。

| 当前阶段 | 条件 | 结果 |
|---|---|---|
| `Proposed(expiresAt)` | `now ≥ expiresAt` | `Dissolved` |
| `Forming(deadline)` | `now ≥ deadline` 且圈内人数 ≥ `settleQuorum`（3） | `Settled(Closed)`，系统消息 `"圈凝固为黄圈"` |
| `Forming(deadline)` | `now ≥ deadline` 且圈内人数 < 3 | `Dissolved` |
| `Forming` | 未到期，圈内人数 < 2 已**持续** `scatterGraceSec`（30 秒） | `Dissolved`（散开提前消散） |
| `Settled` | 该会话最后一条消息（含系统消息；没有消息时用圈的 `created_at`）早于 `now − settledIdleExpireHours`（72 小时） | `Dissolved` |

- "持续"：sweep 第一次看到圈内 < 2 时记下时间（只存在内存 `Ref` 中），一旦恢复到 ≥ 2 就清除；服务重启后重新计时（回执说明）。先判到期，再判散开。
- 每次变为 `Dissolved`：删除该圈所有未处理的 `ToCircle` 邀请，`deadline` 与 `openness` 置空（V1 的 CHECK 要求），系统消息 `"圈已消散"`。
- **并发**：每次阶段变化（sweep、接受、加入、离开）都在一个事务里先 `SELECT … FROM circles WHERE id = ? FOR UPDATE`，重新读取阶段再决定，保证 sweep 与用户命令不会重复推进或相互覆盖。系统消息在事务提交之后写。

### 2.5 圈聊权限（`ConversationAccess` 扩展到 `InCircle`）

- 会话属于哪个圈：按 `circles.conversation_id` 查；属于好友：按 `friendships.conversation_id` 查（025 原逻辑不变）。两者都不是 → `Forbidden("conversation")`。
- **读**：当前成员（任何阶段，包括 `Dissolved`）。离开（`leaveCircle`）的人不能再读。
- **写**：当前成员，且圈未消散（否则 `Conflict("circleDissolved")`），且此刻在世界中（`Conflict("notInWorld")`）并在圈内（`OutOfRange(4.0)`）。非成员 → `Forbidden("conversation")`。`Proposed` 阶段成员只有创建者，因此自然只有创建者能说话。
- `readable` 追加当前成员所在的全部圈会话（含已消散），频道为 `ConversationKind.InCircle(circle)`；收件箱因此出现圈聊。
- `posted` 对圈会话不做事（只有私聊续期）。
- `charge` 对私聊与圈聊都扣 `messageCost`。

### 2.6 `Relations`

- `circles`：自己是成员、未消散的圈，按创建时间排序。
- `incoming` / `outgoing`：加入未过期的 `ToCircle` 邀请（025 只列出搭话与升级）。
- `groups` 仍为空列表（M5）。

### 2.7 附近的圈 `nearbyCircles`

- 调用者须在世界中（`Conflict("notInWorld")`）。返回所有未消散、且圆心格中心落在调用者视野矩形内的圈——视野矩形与 `RosterView` 相同（`|dx| ≤ viewHalfWidth` 且 `|dy| ≤ viewHalfHeight`，以调用者当前位置为中心），不论调用者是否成员。按圆心到调用者的距离升序，同距离按圈 id。
- 只读，不扣费。M4 中 Agent 的 `observe` 复用同一查询。
## 3. 允许修改的文件（白名单）

- `backend/src/main/resources/db/migration/V2__circle_keys.sql`（新建，内容见 §4.4，逐字）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（追加 `spend`；`m0Placeholder` 返回 `Left(Conflict("notInWorld"))`）
- `backend/src/main/scala/ahc/services/social/objects/Requests.scala`（追加 §4.2 的五个请求类型）
- `backend/src/main/scala/ahc/services/social/api/SocialApi.scala`、`social/tables/SocialTables.scala`、`social/routes/SocialRoutes.scala`
- `backend/src/main/scala/ahc/services/chat/api/ConversationAccess.scala`（追加 `charge`；`denyAll` 相应补全，返回 `Forbidden("conversation")`）
- `backend/src/main/scala/ahc/services/chat/api/ChatApi.scala`（`send` 中调用 `charge`；追加 `lastMessageAt`）
- `backend/src/main/scala/ahc/services/chat/tables/ChatTables.scala`（只追加 `lastMessageAt` 的查询）
- `backend/src/main/scala/ahc/Main.scala`（启动 `sweepCircles` 定时任务）
- 测试：`backend/src/test/scala/ahc/services/social/CircleSpec.scala`（新建）、`SocialSpec.scala`（替身 `WorldApi` 补 `spend`；追加搭话扣费用例）、`chat/ChatSpec.scala`（替身补 `charge`；追加消息扣费用例）、`realtime/GatewaySpec.scala`（只给 `TestWorld` 补 `spend`）、`world/WorldSpec.scala`（只追加 `spend` 用例，不改已有用例）、`infrastructure/MigrationSpec.scala`（只追加 V2 用例）
- `contract/openapi.json`、`frontend/src/generated/**`
- `collab/reports/026_rK.md`、`collab/reports/attachments/026/**`

不得修改：`Circle.scala`、`SocialTypes.scala`、`SocialEvent.scala`、`Relations.scala`、`GameRules.scala`、`Vitals.scala`、`V1__init.sql`、`realtime/**`（除 `GatewaySpec` 的替身）、`ApiRouter.scala`、前端源码。

## 4. 冻结的类型与签名

### 4.1 world、chat

```scala
package ahc.services.world.api
trait WorldApi: // [FROZEN] 追加
  /** 在账号锁内结算恢复后足额扣费；不在世界中 → Conflict("notInWorld")。 */
  def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]]

package ahc.services.chat.api
trait ConversationAccess: // [FROZEN] 追加
  /** 即将插入一条新的玩家消息时调用一次；Left 则不写消息。 */
  def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]]

trait ChatApi: // [FROZEN] 追加（内部接口，无端点）
  def lastMessageAt(conversations: List[ConversationId]): IO[Map[ConversationId, Timestamp]]
```

### 4.2 social

```scala
package ahc.services.social.objects
final case class CircleCreateRequest(name: ChannelName, key: IdempotencyKey) derives Codec.AsObject, Schema    // [FROZEN]
final case class CircleRespondRequest(circle: CircleId, accept: Boolean) derives Codec.AsObject, Schema         // [FROZEN]
final case class CircleRequest(circle: CircleId) derives Codec.AsObject, Schema                                 // [FROZEN] join / leave
final case class CircleRenameRequest(circle: CircleId, name: ChannelName) derives Codec.AsObject, Schema        // [FROZEN]
final case class CircleOpennessRequest(circle: CircleId, openness: Openness) derives Codec.AsObject, Schema      // [FROZEN]

package ahc.services.social.api
trait SocialApi: // [FROZEN] 追加
  def createCircle(actor: Actor, request: CircleCreateRequest): IO[Either[CommandError, Circle]]
  def respondCircle(actor: Actor, request: CircleRespondRequest): IO[Either[CommandError, Circle]]
  def joinCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Circle]]
  def leaveCircle(actor: Actor, request: CircleRequest): IO[Either[CommandError, Unit]]
  def renameCircle(actor: Actor, request: CircleRenameRequest): IO[Either[CommandError, Circle]]
  def setOpenness(actor: Actor, request: CircleOpennessRequest): IO[Either[CommandError, Circle]]
  def nearbyCircles(actor: Actor): IO[Either[CommandError, List[Circle]]] // §2.7
  /** 推进全部未消散圈的阶段（§2.4）；由 Main 每 sweepInterval 调用一次。 */
  def sweepCircles: IO[Unit]
object SocialApi:
  val sweepInterval: FiniteDuration = 1.second // [FROZEN]
  // live 的签名不变（025）
```

### 4.3 端点

`SocialRoutes` 追加，前缀 `api/v1/social`，全部受保护、标签 `social` 与 `agent-tool`、中文 summary 与写给 Agent 的 description（写明 MP 消耗与"须人在圈内"的条件）：

| 端点 | 输入 | 输出 |
|---|---|---|
| `POST circle/create` | `CircleCreateRequest` | `Circle` |
| `POST circle/respond` | `CircleRespondRequest` | `Circle` |
| `POST circle/join` | `CircleRequest` | `Circle` |
| `POST circle/leave` | `CircleRequest` | 204 |
| `POST circle/rename` | `CircleRenameRequest` | `Circle` |
| `POST circle/openness` | `CircleOpennessRequest` | `Circle` |
| `GET circle/nearby` | – | `List[Circle]` |

`chat/send` 的 description 追加"每条新消息消耗 1 MP，须在世界中"；`friend/acquaint` 的 description 追加"消耗 8 MP"。

### 4.4 迁移（逐字）

```sql
-- V2__circle_keys.sql：圈的创建幂等键（026）与 sweep 用的部分索引。
ALTER TABLE circles ADD COLUMN idempotency_key uuid;
CREATE UNIQUE INDEX circles_creator_key_idx ON circles (creator_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX circles_live_idx ON circles (phase) WHERE phase <> 'dissolved';
```

## 5. 行为规格

`CircleSpec` 用真实数据库、可控时钟与替身 `WorldApi`（位置与 MP 可设）；MP 规则（W 系列）在 `WorldSpec` 中用真实 `WorldApi.live`。

| # | 场景 | 期望 |
|---|---|---|
| W1 | 在世界中、MP 50，`spend(15)`（时钟不动） | 返回 MP 35；再 `selfStatus` 一致 |
| W2 | MP 10 时 `spend(15)`；不在世界中 `spend(1)` | `NotEnoughMp(15, 10)` 且 MP 不变；`Conflict("notInWorld")` |
| W3 | MP 100、时钟冻结，10 个并发 `spend(15)` | 恰好 6 个成功，最终 MP 10 |
| M1 | 搭话成功 | MP −8；同键重放、距离不够、已有未决邀请都不扣费；MP 7 时 → `NotEnoughMp(8, 7)` 且没有邀请 |
| M2 | 发消息 | 每条新消息 MP −1；同键重放不扣；系统消息不扣；MP 0.5 → `NotEnoughMp(1, 0.5)`，seq 不变；不在世界中 → `Conflict("notInWorld")` |
| K1 | A 在 (50,37) 画圈；B 距 3.9、C 距 4.1、D 距 2 但屏蔽了 A | MP −15；`Proposed(now+60)`；成员 [A]；只有 B 收到 `ToCircle`；会话第 1 条是 `"… 画了一个圈「…」"` |
| K2 | 同键重放；不同键 | 同一个圈且不再扣费；不同键得到第二个圈 |
| K3 | 时钟 +60 秒后 sweep | `Dissolved`，邀请删除，系统消息 `"圈已消散"`；B 再接受 → `NotFound("invitation")` |
| K4 | B 接受；C（另行邀请）再接受 | B 接受后 `Forming(now+120)`、成员 [A,B]、系统消息；C 接受后仍 `Forming`、成员 3 人 |
| K5 | 到期时 3 名成员都在圈内；另一圈只有 2 人在圈内 | 前者 `Settled(Closed)` + `"圈凝固为黄圈"`；后者 `Dissolved` |
| K6 | Forming 中只剩 1 人在圈内：29 秒后回到 2 人；之后再降到 1 人满 30 秒 | 第一次不消散（计时清零）；第二次 `Dissolved` |
| K7 | 圈聊 | 成员在圈内可发；走出圈外发 → `OutOfRange(4.0)`，但仍可读历史；非成员读写 → `Forbidden("conversation")`；消散后写 → `Conflict("circleDissolved")`、读仍可；Proposed 阶段创建者可发 |
| K8 | 加入 | `Settled(Open)` 且在圈内 → 成员 + 系统消息；`Closed` 或 `Forming` → `Forbidden("circleClosed")`；圈外 → `OutOfRange(4.0)`；重复 → `Conflict("alreadyMember")` |
| K9 | 离开 | 失去读写；最后一名成员离开 → `Dissolved` |
| K10 | 改名与开放 | 非创建者 → `Forbidden("notCreator")`；非 Settled 设开放 → `Conflict("notSettled")`；成功时各有系统消息 |
| K11 | Settled 后最后一条消息在 72 小时前 / 71 小时 59 分前 | 前者 sweep 后 `Dissolved`；后者不变 |
| K12 | 收件箱与关系 | 成员的收件箱出现 `InCircle(circle)`；`relations.circles` 不含已消散的圈；B 的 `incoming` 含 `ToCircle` 邀请，A 的 `outgoing` 含之 |
| K13 | 并发：Proposed 到期的同一时刻 B 接受 vs sweep；5 人同时加入 Open 圈 | 结果二选一且一致（`Forming` 含 B，或 `Dissolved` 且 B 得 `NotFound`），不存在"邀请已删但成员未加"；5 人全部成为成员，各一条系统消息 |
| K14 | 7 个新端点未登录 / 写请求不带 CSRF | 401 / 403 |
| K16 | 附近的圈：视野内两个圈（一个 Settled、一个 Proposed）、视野外一个、视野内一个已消散 | 只返回前两个，按距离升序；调用者不在世界中 → `Conflict("notInWorld")` |
| K15 | 025 的 S1–S13 | 全部仍通过（替身 `spend` 返回成功） |

## 6. 禁止事项

- 不实现实时推送（EventBus、`Relay`、扣费后的 `Status` 推送）、群（M5）、驱赶与社交冷却。
- 不改 `GameRules` 的字段与数值；不改 V1；V2 只能是 §4.4 的原文。
- 不在 `Ref.modify` 的函数里访问数据库（019 的规则）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED`，或负载用例只因超时失败（D-018 的条件），允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.social.* ahc.services.chat.* ahc.infrastructure.MigrationSpec"`，再 `sbt "testOnly ahc.services.world.WorldSpec -- *W1* *W2* *W3*"`（或等价的名称过滤） | 全部通过，覆盖 W1–W3、M1–M2、K1–K16 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`ContractSchemaSpec` | 新增 7 条受保护操作；Spec 通过；WS 契约与 025 逐字节相同 | 路径列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端；四个账号各用一个轻量同源页面保持 `/ws`（025 r1 的做法），都在出生点附近；curl：A 画圈 → B、C 接受 → 等到 `formingSec` 过去（真实 120 秒）→ `relations` 显示 `Settled(Closed)` → 三人各在圈聊发一条 → A 设为开放 → 第四个账号 D 走进圈内 `circle/nearby` 看到该圈并 `circle/join` → 读历史与收件箱；记录每步 MP（`Status` 或 `selfStatus`） | 每步状态码与响应体符合 §2、§5；系统消息顺序正确 | `rK-curl.txt`（Cookie 打码） |
| A6 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `charge` 在 `send` 事务中的位置与失败回滚方式；扣费后写库失败时 MP 不退的情形。
- sweep 的定时任务如何随服务启动与停止；散开计时只在内存中的影响。

## 9. 已裁定事项（起草时的开放问题）

1. **V2 迁移**：同意，内容按 §4.4 逐字。
2. **发消息须在世界中**：同意。v1 的聊天窗只在世界页上，且用户已定"最后一个页面关闭、宽限期结束后暂停 Agent 的全部写操作（含聊天）"；人类关掉世界页后同样不能发消息。
3. **Settled 默认 `Closed`**：同意，由创建者改为 `Open`。
4. **"大幅度移出圈"**：解释为距圆心 > `circleRadius`，不另加余量；30 秒的 `scatterGraceSec` 已经提供容忍。
5. **接受圈邀请不要求人在圈内**：同意；发言仍受 §2.5 写权限约束。
6. **`leaveCircle` 不保留读权限**：同意。README §2.5"离开圈的成员仍可阅读历史"指人走出圈外（仍是成员），不是主动退出成员。
7. **扣费后写库失败不退款**：同意，回执说明。
8. **拆分**：实时推送作为看板提案 026b，不是 M3 的必需项；027 / 028 在此之前用轮询。"附近的圈"放进本工单（§2.7），以便 028 不必等 026b。