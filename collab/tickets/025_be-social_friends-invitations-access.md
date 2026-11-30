# 025 · 搭话、临时 / 永久好友、屏蔽、私聊权限与收件箱（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M3 |
| 层-模块 | be-social |
| 依赖 | **024 DONE**（[r2](../reviews/024_r2.md)，T = `b3e26d0`）（`ChatApi.createConversation` / `postSystem`、`ConversationAccess`、契约串行）；009 / 019（`WorldApi.avatars` 给出在线角色位置）；001（表 `friendships`、`invitations`、`blocks`）；000（`Relations`、`Friendship`、`FriendTier`、`Invitation`、`InvitationSubject`） |
| 版本 | v1（2026-11-30） |

## 1. 目标

两个在世界中彼此靠近的玩家可以"搭话"成为临时好友，获得一个私聊会话；双方确认后升级为永久好友；可以删除好友、屏蔽与解除屏蔽。chat 的访问控制从 `denyAll` 换成 social 的真实实现；新增收件箱。圈、群、MP 扣费与实时推送不在本工单（026 及后续）。

## 2. 背景与已定规则

- README §2.5（临时好友 24 小时、永久好友上限 200）、§2.6（屏蔽）、§7.5、§8.4、§8.5（`chat/inbox`）、§10。
- **搭话 `acquaint(to)`**：双方都必须在世界中（`WorldApi.avatars` 返回的 `AvatarView(accountId, pos, _)` 中有位置），距离（`Pos.distanceTo`）≤ `interactRadius`（4.0）；不得对自己；双方任一屏蔽对方 → `Forbidden("blocked")`；已是有效好友（永久，或未过期的临时）→ `Conflict("alreadyFriends")`；已有一条未过期的相同邀请 → `Conflict("invitationPending")`；过期的旧邀请直接替换。邀请有效期 `inviteTtlSec`（60 秒）。幂等键：同一发送者同一键重试返回同一条邀请。
- **回应 `respond(from, subject, accept)`**（subject ∈ {Acquaint, Promote}）：邀请不存在或已过期 → `NotFound("invitation")`。接受 Acquaint：创建 `Direct` 会话（`ChatApi.createConversation`），写入临时好友（`expires_at = now + tempFriendTtlHours`），会话写一条系统消息 `"<A 的 handle> 与 <B 的 handle> 成为临时好友"`。拒绝：删除邀请。两种情况都删除邀请；接受时还删除双方之间**反方向**的同类邀请（互相搭话时只成一次好友）。若双方之前曾是好友（关系已过期但行仍在），复用原会话并更新为新的临时期限。同一对账号的"成为好友 / 升级"用按有序账号对加锁（与 019 的 `KeyedLocks` 同类）串行化，保证只创建一个会话、不留孤立会话。
- **升级 `promote(to)`**：必须是有效的临时好友，否则 `Conflict("notTemporaryFriend")`；任一方永久好友数已达 200 → `Conflict("friendLimit")`。对方接受后 `tier = permanent`、`expires_at = NULL`，系统消息 `"… 成为永久好友"`。
- **临时好友的期限**：每当私聊会话里有一条新消息（玩家消息，非系统消息），期限延长到"该消息时间 + 24 小时"。实现方式：`ConversationAccess` 新增回调 `posted`，由 `ChatApi.send` 在成功追加后调用（§4）。过期的临时好友在 `relations` 中不出现。
- **删除 `remove(other)`**：删除好友行；会话与历史保留但双方都失去访问。
- **屏蔽 `block(target)`**：写入 `blocks`；删除双方之间所有未处理的邀请；**删除**双方的好友关系（若有）。`unblock` 只删除屏蔽记录，不恢复好友。
- **私聊访问（`ConversationAccess` 的真实实现）**：对 `Direct` 会话——好友行存在（无论是否过期）→ 可读；有效好友且双方都未屏蔽对方 → 可写；否则 `Forbidden("conversation")`。圈与群的会话在 026 / M5 接入，本工单对它们返回 `Forbidden("conversation")`。
- **收件箱 `chat/inbox`**：当前 Actor 可读的全部会话，每项 `InboxEntry(conversation, channel, unread, last)`；`unread` = 最大 seq − 该账号的已读位置（无已读记录按 0；自己发的消息也计入，不做特殊处理）；按 `last.sentAt` 倒序，没有消息的排在最后。
- `relations` 中 `circles`、`groups` 暂为空列表。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/social/objects/Requests.scala`（新建：`AcquaintRequest`、`PromoteRequest`、`RespondRequest`、`OtherRequest`）
- `backend/src/main/scala/ahc/services/social/tables/SocialTables.scala`（新建）
- `backend/src/main/scala/ahc/services/social/api/SocialApi.scala`（新建：含 `ConversationAccess` 的实现）
- `backend/src/main/scala/ahc/services/social/routes/SocialRoutes.scala`（新建）
- `backend/src/main/scala/ahc/services/chat/api/ConversationAccess.scala`（追加 §4 的两个方法；`denyAll` 相应补全）
- `backend/src/main/scala/ahc/services/chat/api/ChatApi.scala`（成功追加玩家消息后调用 `access.posted`；新增 `inbox`）
- `backend/src/main/scala/ahc/services/chat/tables/ChatTables.scala`（只追加收件箱查询）
- `backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala`（追加 `GET inbox`）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`、`backend/src/main/scala/ahc/Main.scala`（装配：先建 `ChatApi`，再建 `SocialApi`，用 `Deferred` 或惰性引用解决 chat ↔ social 的相互依赖，回执说明方式）
- `backend/src/test/scala/ahc/services/social/SocialSpec.scala`（新建）、`backend/src/test/scala/ahc/services/chat/ChatSpec.scala`（追加收件箱与 `posted` 用例）、其他 Spec 的 `httpApp` 调用处
- `contract/openapi.json`、`frontend/src/generated/**`
- `collab/reports/025_rK.md`、`collab/reports/attachments/025/**`

不得修改：`Relations.scala`、`Circle.scala`、`SocialTypes.scala`、`SocialEvent.scala`、`Message.scala`、`MessageChain.scala`、`RiskFlags.scala`、`V1__init.sql`、前端源码。

## 4. 冻结的类型与签名

```scala
package ahc.services.chat.api
trait ConversationAccess: // [FROZEN] 追加两个方法
  def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]]
  /** 一条玩家消息成功追加后调用（系统消息不调用）。 */
  def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit]
  /** actor 可读的全部会话及其频道。 */
  def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]]

trait ChatApi:
  def inbox(actor: Actor): IO[List[InboxEntry]] // [FROZEN] 追加
```

```scala
package ahc.services.social.objects
final case class AcquaintRequest(to: AccountId, key: IdempotencyKey) derives Codec.AsObject, Schema               // [FROZEN]
final case class PromoteRequest(to: AccountId) derives Codec.AsObject, Schema                                    // [FROZEN]
final case class RespondRequest(from: AccountId, subject: InvitationSubject, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class OtherRequest(other: AccountId) derives Codec.AsObject, Schema                                   // [FROZEN] remove / block / unblock 共用

package ahc.services.social.api
trait SocialApi: // [FROZEN]
  def relations(actor: Actor): IO[Relations]
  def acquaint(actor: Actor, request: AcquaintRequest): IO[Either[CommandError, Invitation]]
  def promote(actor: Actor, request: PromoteRequest): IO[Either[CommandError, Invitation]]
  def respond(actor: Actor, request: RespondRequest): IO[Either[CommandError, Relations]]
  def remove(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def block(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def unblock(actor: Actor, request: OtherRequest): IO[Either[CommandError, Unit]]
  def access: ConversationAccess
object SocialApi:
  /** 返回 IO：内部创建按账号对加锁用的 `KeyedLocks`。 */
  def live(xa: Transactor[IO], chat: ChatApi, world: WorldApi, clock: IO[Timestamp] = Timestamp.now): IO[SocialApi] // [FROZEN]
```

**端点**（`SocialRoutes`，前缀 `api/v1/social`，全部受保护、`errorOut(CommandError.output)`、标签 `social` 与 `agent-tool`，中文 summary 与写给 Agent 的 description）：

| 端点 | 输入 | 输出 |
|---|---|---|
| `GET relations` | – | `Relations` |
| `POST friend/acquaint` | `AcquaintRequest` | `Invitation` |
| `POST friend/promote` | `PromoteRequest` | `Invitation` |
| `POST friend/respond` | `RespondRequest` | `Relations` |
| `POST friend/remove` | `OtherRequest` | 204 |
| `POST block` | `OtherRequest` | 204 |
| `POST unblock` | `OtherRequest` | 204 |

外加 `ChatRoutes` 的 `GET api/v1/chat/inbox` → `List[InboxEntry]`（同样带 `agent-tool`）。`respond` 的 `subject` 为 `ToCircle` / `ToGroup` 时 → `Invalid("subject")`（026 / M5 再开放）。

## 5. 行为规格（`SocialSpec` 用真实数据库与测试替身 `WorldApi` 控制位置与时钟）

| # | 场景 | 期望 |
|---|---|---|
| S1 | A、B 相距 3.9 格 → A 搭话 B；B 接受 | B 的 `incoming` 有该邀请；接受后双方 `friends` 各一条 `Temporary(expiresAt = now + 24h)`，共用一个会话；会话第 1 条是系统消息 |
| S2 | 相距 4.1 格；A 或 B 不在世界中；对自己 | `OutOfRange(4.0)`；`Conflict("notInWorld")`；`Invalid` |
| S3 | 重复搭话（同键 / 不同键） | 同键返回同一邀请；不同键 → `Conflict("invitationPending")`；邀请过期（时钟 +61 秒）后可再次搭话 |
| S4 | 过期邀请被接受 | `NotFound("invitation")` |
| S5 | A 在私聊发消息（时钟 +10 小时） | 期限变为该消息时间 + 24 小时；系统消息不延长 |
| S6 | 时钟超过期限 | `relations` 不再列出；会话仍可读、不可写（`send` → `Forbidden("conversation")`）；再次搭话并接受 → 复用原会话 |
| S7 | 升级：A 对临时好友 B `promote`，B 接受 | 双方 `Permanent`，系统消息；对非临时好友 `promote` → `Conflict("notTemporaryFriend")` |
| S8 | `remove` | 双方 `friends` 中消失；会话读写都 `Forbidden` |
| S9 | B 屏蔽 A | A 对 B 搭话 → `Forbidden("blocked")`；未处理邀请与好友关系被删除；B 的 `blocked` 含 A；`unblock` 后可以重新搭话 |
| S10 | 收件箱：A 有两个私聊，各有若干消息与不同已读位置 | 按最后一条消息时间倒序；`unread` 正确；`channel = Direct` |
| S11 | 第三方 C 读 A–B 的会话 | `Forbidden("conversation")` |
| S12 | 并发：A、B 同时互相搭话并同时接受 | 只产生一个好友关系、一个会话；`conversations` 表中没有多出的会话；两条反向邀请都已删除（回执说明加锁方式） |
| S13 | 未登录 / 写请求不带 CSRF | 401 / 403 |

## 6. 禁止事项

- 不实现圈、群、MP 扣费、实时推送（EventBus / `Relay`）、Agent 闸门。
- 不改冻结的社交类型与 V1 迁移；需要新列或索引 → `BLOCKED`。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.social.* ahc.services.chat.*"` | 全部通过，覆盖 S1–S13 与 024 的全部用例 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`ContractSchemaSpec` | 新增 8 条受保护操作（7 条 social + `chat/inbox`）；Spec 通过 | 路径列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端，用 curl（两个账号的 Cookie）走一遍 S1 → 私聊各发一条 → 收件箱 → 升级 → 删除 | 每步状态码与响应体符合 §5 | `rK-curl.txt`（Cookie 打码） |
| A6 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

注：A5 需要两个账号都"在世界中"才能搭话——用 `m1-ws` 中的方法，在一个轻量页面里为每个账号各开一个 `/ws` 连接并保持，再用 curl 调 HTTP 端点；回执写明做法。

## 8. 回执要求

- 受测提交 T 与干净工作区证明；chat ↔ social 相互依赖的装配方式。
