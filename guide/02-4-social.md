# 第 2.4 章 · social：好友、屏蔽、圈、永久群

> social 是全项目**规则最多**的模块。它决定“谁和谁是什么关系”，因此也决定了“谁能在哪个会话里说话”：chat 模块自己不判断权限，全部来问 social（2.0 节讲过的 `ConversationAccess` 依赖倒置）。
>
> 对应 README：§7.4（社交类型）、§8.4（社交 API）；决策 D-056（圈邀请）、D-059（屏蔽/驱赶）、m5 永久好友与永久群。

| 层 | 文件 | 行数 |
|---|---|---|
| objects | [Relations.scala](../backend/src/main/scala/ahc/services/social/objects/Relations.scala)、[Circle.scala](../backend/src/main/scala/ahc/services/social/objects/Circle.scala)、[Requests.scala](../backend/src/main/scala/ahc/services/social/objects/Requests.scala)、[SocialEvent.scala](../backend/src/main/scala/ahc/services/social/objects/SocialEvent.scala)、[SocialTypes.scala](../backend/src/main/scala/ahc/services/social/objects/SocialTypes.scala) | 约 180 |
| api | [SocialApi.scala](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala)（好友 + 圈 + 访问控制）、[PermanentGroups.scala](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala)（永久群） | 675 + 185 |
| routes | [SocialRoutes.scala](../backend/src/main/scala/ahc/services/social/routes/SocialRoutes.scala) | 137 |
| tables | [SocialTables.scala](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala)、[GroupTables.scala](../backend/src/main/scala/ahc/services/social/tables/GroupTables.scala) | 344 + 87 |

**读这一章的建议顺序：** 2.4.1 先看懂四种关系各自的“状态机”，再看 2.4.2 的收件箱，然后挑一条流程（推荐“搭话 → 临时好友”）对着代码走一遍，最后看 2.4.6 访问控制。

---

## 2.4.1 objects：四种关系，四个状态机

### ① 好友：[Relations.scala](../backend/src/main/scala/ahc/services/social/objects/Relations.scala)

```scala
enum FriendTier:
  case Temporary(expiresAt: Timestamp)   // 临时好友：有到期时间
  case Permanent                          // 永久好友：没有

final case class PromoteProgress(mine: Int, theirs: Int, needed: Int)   // 升级进度：双方各自发了几条
final case class Friendship(other: AccountId, conversation: ConversationId,
                            tier: FriendTier, progress: Option[PromoteProgress])
```

```
            搭话被接受（双向）                 双方各发 ≥3 条 + 人类发起升级 + 对方人类接受
  陌生人 ─────────────────────▶ 临时好友(24h) ───────────────────────────────▶ 永久好友
     ▲                            │  ▲                                            │
     │      到期（不删行，只是失效）│  │ 任一方发玩家消息 → 到期时间顺延到“发言时刻+24h”│
     │                            ▼  │                                            │
     └──────── 删除 / 屏蔽 ◀───── 已过期（可读不可写）                     删除 / 屏蔽 ─┘
```

要点：
- **一对人只有一行。** 表 `friendships` 用 `(a, b)` 存，`a = LEAST(x, y)`、`b = GREATEST(x, y)`（[SocialTables.scala#L28](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L28)）。这样“A 和 B”与“B 和 A”不可能存成两行。
- **永久 = `expires_at IS NULL`，并且 `tier = 'permanent'`。** 两列表达的是同一件事，代码里两种写法都有（`hasRoom` 看 `tier`，`relations` 看 `expires_at`）。数据库用 `CHECK ((tier = 'temporary') = (expires_at IS NOT NULL))` 保证两列永远一致，另有 `CHECK (a < b)`（[V1__init.sql#L84-L86](../backend/src/main/resources/db/migration/V1__init.sql#L84)）。
- **临时好友过期不删行**，只是从 `relations` 里不再显示、不能再写。私聊记录还在，并且仍然可读（测试 S6）。之后两人再次搭话成功时，`befriend` 用 `ON CONFLICT … DO UPDATE` 把同一行改回临时好友，**复用原来的会话**，历史记录接得上（[#L168-L171](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L168)）。
- **续期**：每发一条玩家消息，chat 调 `access.posted`，进而调 `SocialTables.extend`，把到期时间改成 `GREATEST(原到期, 发言时刻 + 24h)`（[#L329](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L329)）。系统消息不续期（S5）。
- `PromoteProgress` 不存表，每次读的时候现数：`ChatApi.playerMessageCounts` 统计这段私聊里双方各发了几条**玩家**消息（[#L35-L45](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L35)）。门槛是 `GameRules.promoteMinMessagesEach = 3`。

### ② 邀请：同一个结构，四种主题

```scala
enum InvitationSubject:
  case Acquaint                 // 搭话（想成为临时好友）
  case Promote                  // 临时 → 永久
  case ToCircle(id: CircleId)   // 进圈
  case ToGroup(id: GroupId)     // 进永久群 / 永久群表决

final case class Invitation(from: AccountId, to: AccountId, subject: InvitationSubject, expiresAt: Option[Timestamp])
```

邀请**没有自己的 ID**，靠“(谁发的, 发给谁, 什么主题)”这个**自然键**识别。所以回应邀请时，请求体里写的是 `from` + `subject`，而不是某个邀请 ID。

### ③ 圈：[Circle.scala](../backend/src/main/scala/ahc/services/social/objects/Circle.scala)

```scala
enum CirclePhase:
  case Proposed(expiresAt: Timestamp)   // 刚画出来，等第一个人进来
  case Forming(deadline: Timestamp)     // 有人进来了，90 秒内凑人
  case Settled(openness: Openness)      // 凝固成“黄圈”，Open 时别人可以自己走进来加入
  case Dissolved                        // 已消散（只剩历史）

final case class Circle(id, conversation, creator, center: Tile, name: ChannelName,
                        phase: CirclePhase, members: List[AccountId])
```

```
 画圈(15 MP) ──▶ Proposed ──60 秒没人进──▶ Dissolved
                   │ 第一个人接受并人在圈内
                   ▼
                 Forming ──(在场人数 < 2 持续 30 秒)──▶ Dissolved
                   │ 到 90 秒截止：在场 ≥ 3 人 → Settled(Closed)，否则 → Dissolved
                   ▼
                 Settled ──72 小时没有任何消息──▶ Dissolved
                   │ 最后一个成员退出 ──▶ Dissolved（任何阶段都适用）
```

- “在场”指人在世界里，并且离圆心 ≤ `circleRadius = 4` 格。
- 状态推进几乎都发生在后台的 `sweepCircles`（每秒一次，见 2.4.4）。只有“第一次接受 → Forming”和“最后一人退出 → Dissolved”是在请求里直接改的。
- 数值来自 [GameRules.scala](../backend/src/main/scala/ahc/services/world/objects/GameRules.scala)（`formingSec`、`settleQuorum = 3`、`scatterGraceSec = 30`、`settledIdleExpireHours = 72`），Proposed 的 60 秒是 `SocialApi.proposalTtlSec`。

### ④ 永久群

```scala
enum GroupPhase:
  case Voting(deadline: Timestamp, needed: Int)   // 表决中：24 小时内亲手选择
  case Active                                     // 已成立
  case Dissolved                                  // 人数不足而解散，成员保留只读记录

final case class Group(id, conversation, name, owner, members, phase)
```

```
 黄圈的人类圈主发起“保存为永久群” ──▶ Voting(24h, needed = 3)
     │ 所有人都回应了，或到了截止时间：
     │   接受的人数（含圈主）≥ 3 → Active；否则整个群和它的会话被删除
     ▼
   Active ──有人退出后剩余 1–2 人──▶ Dissolved（只读）
     │      群主退出 → 最早加入的成员继任
     │      最后一人退出 → 删除会话
```

和圈的区别：**圈要求人在现场**（发言要在半径内），**永久群不要求**，可以“在家”发言（G7）。永久群只能邀请**群主的永久好友**，上限 50 人。

### ⑤ 其他对象

- [Requests.scala](../backend/src/main/scala/ahc/services/social/objects/Requests.scala)：收件箱 `Requests(pending, missed, queued)` 和各种请求体（`AcquaintRequest`、`RespondRequest`、`OtherRequest`、`CircleCreateRequest` …）。`MissedRequest` 多一个 `nearby: Boolean`：错过的邀请的发起人现在是否在你视野内，前端据此提示“TA 还在附近”。
- [SocialEvent.scala](../backend/src/main/scala/ahc/services/social/objects/SocialEvent.scala)：实时推送的五种事件 `InvitationSent / InvitationClosed / CircleChanged / FriendshipChanged / GroupChanged`。它们怎么变成 WebSocket 帧，见 2.7 节。
- [SocialTypes.scala](../backend/src/main/scala/ahc/services/social/objects/SocialTypes.scala)：`CircleId`、`GroupId`，以及 `ChannelName`（圈名/群名，1–24 字）。

---

## 2.4.2 收件箱：上限 20、排队、错过

这是 m5.3 前后加进来的机制（[V3__request_inbox.sql](../backend/src/main/resources/db/migration/V3__request_inbox.sql)），读懂它才能读懂后面所有“发邀请”的代码。

- 所有邀请都先以 `queued = true` 插入 `invitations` 表（[saveInvite, #L123](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L123)）。
- 紧接着调 `refreshInbox`（[#L107](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L107)），一条 SQL 做两件事：
  1. 把收件人已过期的邀请从 `invitations` **搬到** `missed_requests`（`WITH expired AS (DELETE … RETURNING *) INSERT …`）。
  2. 如果收件人手上“可见的待处理邀请”不到 `pendingRequestCap = 20` 个，就按到达顺序（`arrival_seq`）放出若干个排队中的邀请，`queued = false`。
- **搭话和升级邀请的 10 分钟有效期从“放出来”那一刻开始算**（`expires_at = now + inviteTtlSec`），而不是从发出时算。所以排队再久也不会一放出来就过期。
- 圈邀请没有自己的到期时间，跟着圈走；群邀请的到期时间是表决截止时间。
- 错过的邀请保留 `missedKeepDays = 7` 天，由 `clearOld` 清理。
- `lockInbox` 先对收件人的 `accounts` 行加 `FOR NO KEY UPDATE` 锁：同一个人的收件箱同一时刻只有一个事务在整理，避免两个事务同时放出第 20 个名额。
- 每秒的 sweep 会找出“有过期邀请”或“有排队且有空位”的收件人（`inboxWork`），逐个 `refresh`，所以即使收件人不在线，排队也会推进。

`refresh` 返回“这次新放出来的邀请”，调用方对每个都推一个 `InvitationSent` 事件。**注意：放出来的才推送**，还在排队的对方看不到。

---

## 2.4.3 api：好友这一半

### 公共小工具（[SocialApi.scala#L76-L151](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L76)）

| 名字 | 作用 |
|---|---|
| `socialAction(actor)(…)` | 先问 world `checkSocial`：被驱赶后有一段社交冷却（D-059），冷却中直接拒绝 |
| `withPair(x, y)(…)` | 对两个账号按 UUID 字符串顺序**依次加进程内锁**。固定顺序避免死锁（和 world 的 repel 一样的思路）。`x == y` 直接返回“不能选择自己” |
| `near(x, y)` | 两人都在世界里，且距离 ≤ `interactRadius = 4` |
| `notBlocked(x, y)` | **任一方向**有屏蔽就算屏蔽（[blocked, #L53](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L53)） |
| `canPromote` | 是有效临时好友 + 双方消息数都达标 + 双方永久好友都不到 200 个 |
| `replay(…)` | 幂等重放：同一个幂等键再来一次，直接返回上次的结果（存在 `social_invite_receipts`，保留 24 小时）。同一个键换了目标会返回 `Conflict("idempotencyKey")` |
| `publishSafely` | 推送失败只打日志，**不影响已经提交的数据库事务** |

### 一条流程：搭话 → 临时好友（[acquaint, #L202](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L202)）

A 向 B 搭话：

1. `socialAction`：A 不在社交冷却中。
2. `withPair(A, B)`：锁住两人。
3. `replay`：如果是同一个幂等键的重试，直接返回原邀请，**不再扣 MP**（S3）。
4. 校验：没有屏蔽 → 两人距离 ≤ 4 → 还不是有效好友。
5. 看看 **B 是否已经向 A 搭过话**（`reverse`）：
   - **没有**：走 `invite`，扣 A 8 MP，写入一条 `Acquaint` 邀请，推送给 B。
   - **有**：说明两人“对上眼了”，A 这次搭话直接等于接受。扣 A 8 MP，调 `accept`，两人立刻成为临时好友（S12 测的就是两人同时互相搭话时只产生一段关系、一个会话）。
6. B 之后调 `respond(accept = true)` 时走 [accept, #L244](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L244)：
   - 再查一遍屏蔽和好友状态（邀请发出后情况可能变了）。
   - 没有旧会话就新建一个 `Direct` 会话；有就复用（过期的临时好友重新认识）。
   - 一个事务里：`befriend`（写好友行）+ `close`（删除两个方向的同主题邀请）+ 幂等回执。
   - 提交后发一条系统消息“A 与 B 成为临时好友”。

**为什么发系统消息放在事务之后？** chat 的 `postSystem` 会推送实时事件，它不能参与 social 的数据库事务。整个块包在 `IO.uncancelable` 里，保证“写库”和“发系统消息”之间不会被取消打断。

### 升级为永久好友（[promote, #L230](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L230)）

- **只能人类发起，只能人类接受**：`promote` 里判断 `actor.via != Human`；`respond` 里对 `Promote` 主题也判断一次（[#L269](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L269)）。路由层也是 `humanOnly`。三处都挡，是因为“永久”关系不该由 Agent 替主人决定。
- 接受时再跑一遍 `canPromote`，然后 `SocialTables.promote` 把 `tier` 改成 `permanent`、`expires_at` 置空。

### 删除、屏蔽、解除屏蔽

| 操作 | 实际做了什么 |
|---|---|
| `remove`（[#L290](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L290)） | 删除好友行（**临时和永久都删**）。双方都失去这段私聊的读写权限，但消息本身还在库里（S8） |
| `block`（[#L302](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L302)） | 写一条 `blocks`；删除两人之间**所有方向、所有主题**的邀请和“等待进圈”记录；删除好友行。先 `FOR UPDATE` 锁住相关邀请，再读，这样“被这次屏蔽关掉的邀请”只会由这一个命令推送关闭事件 |
| `unblock` | 只删除**我**施加的屏蔽。如果对方也屏蔽了我，`blocked` 仍然为真 |

屏蔽是单向记录、双向生效：`blocks` 表里是 (屏蔽者, 被屏蔽者)，但 `blocked(x, y)` 两个方向都查。

---

## 2.4.4 api：圈这一半

### 画圈（[createCircle, #L348](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L348)）

1. 用 `(创建者, 幂等键)` 查是否已经画过，画过就原样返回（K2：并发重放只画一个圈、只扣一次）。
2. 圆心 = 创建者脚下的格子；圈内其他在线玩家 = 收件人。
3. 在 `circleLocks.withKey(圈 ID)` + `uncancelable` 里：扣 15 MP → 新建 `Circle` 会话 → 一个事务里写圈、写创建者为成员、给每个**没有屏蔽关系**的收件人发 `ToCircle` 邀请。
4. 提交后：系统消息“某某画了一个圈「…」”，推送邀请和 `CircleChanged`。

`CircleChanged` 推给谁（[circleChanged, #L98](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L98)）：圈成员 + **圆心在自己视野内的所有在线玩家** + 刚离开的人。所以路过的人也能在地图上看到这个圈。

### 修改圈的统一入口：`editCircle`（[#L393](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L393)）

接受、加入、退出、改名、设开放都走它：

```
circleLocks(圈 ID)  ← 进程内锁：保证“系统消息”的顺序和“数据库变更”的顺序一致
 └─ 事务：SELECT … FOR UPDATE 锁圈行 → 执行 edit → 重新读圈
 └─ 提交后：按顺序发系统消息、关闭邀请、推送 CircleChanged
```

注释里说得很清楚：**真正保护数据的是数据库行锁**，进程内锁只负责公告顺序。

### 接受圈邀请：人不在圈里怎么办（[respondCircle, #L458](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L458)）

- 人在圈内 → 立刻成为成员；如果圈还是 Proposed，推进到 Forming。
- 人不在圈内 → 写一条 `circle_arrivals`（“已接受，等走进去”）。每秒的 sweep 里 `admitArrivals` 检查：走进半径了就正式加入。
- **Agent 接受时会自动走过去**：`travel` 让角色寻路到圈边（`world.circleDestination`），加入后 `stay` 让角色留在圈里（2.3 节的 BodyPlanner）。人类接受则要自己走。

### 主动加入、退出、改名、开放

- `joinCircle`：只能加入 `Settled(Open)` 的圈，人必须在半径内（K8）。
- `leaveCircle`：任何位置都能退；最后一个人退出时圈立刻 Dissolved（K9）。退出后连历史也看不到了。
- `renameCircle` / `setOpenness`：只有创建者；`setOpenness` 只对已凝固的圈有效（K10）。

### 每秒一次的 `sweepCircles`（[#L575](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L575)）

按顺序做：

1. `admitArrivals`：把“已接受且已走进来”的人加进圈。
2. 对每个未消散的圈，在它的锁里调用纯函数 [advance](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L557) 决定下一阶段（规则见 2.4.1 的状态图），有变化就写库、发“圈已消散”/“圈凝固为黄圈”、推送。
   - “连续 30 秒人数不足”的起始时间存在内存 `Ref`（`scattered`）里，不在数据库里。
   - 判断黄圈是否闲置 72 小时：先批量查一次最后消息时间，进锁之后**再查一次**，因为中间可能刚有人说话（K11）。
3. `groups.sweep`：结算到期或已全部回应的永久群表决。
4. `inboxWork` + `refresh`：推进所有人的收件箱排队。
5. `clearOld`：清理 7 天前的错过记录和过期的幂等回执。

`advance` 是纯函数（输入圈、时间、位置，输出新阶段），所以 K3–K6 能精确测试“正好 60 秒”“29 秒回来就重新计时”这种边界。

### 邀请别人进圈（[inviteCircle, #L414](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L414)）

D-056 加的：圈成员可以邀请**视野内**的玩家。Forming 或开放的黄圈任何成员都能邀请；封闭黄圈只有创建者能邀请。同样有幂等键重放。

---

## 2.4.5 永久群：[PermanentGroups.scala](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala)

这个类单独拆出来，是因为它的写法和 SocialApi 不一样：**整个操作在一个数据库事务里完成**，事务提交后再执行一段 `afterCommit`（推送、系统消息）。

```scala
private case class Change[A](value: A, afterCommit: IO[Unit])
private def run[A](work: Result[Change[A]]) =
  IO.uncancelable(_ => work.value.transact(xa).flatMap(_.traverse(c => c.afterCommit.as(c.value))))
```

这个模式的好处是：**事务回滚了，推送就不会发出去**。不会出现“通知说你进群了，其实没进”。

| 方法 | 谁能调 | 要点 |
|---|---|---|
| `save`（[#L85](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala#L85)） | 黄圈的人类创建者 | 同一个圈同时只能有一个表决。给圈里其他没屏蔽的成员发 `ToGroup` 邀请，截止时间 24 小时 |
| `respond`（[#L134](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala#L134)） | 人类本人 | 表决期间：截止前回应有效。已成立的群：接受时还要满足“是群主的永久好友”。**排队中的邀请不能回应**（`case (i, false)`），但它也算“还没投票”（G8） |
| `settle`（[#L58](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala#L58)） | 内部 | 还有人没回应且没到截止 → 不动。否则：接受人数 ≥ 3 → 成立，在群聊和原圈聊各发一条公告；不足 → 删除群和它的会话，原圈里公告“人数不足，未能成立” |
| `invite`（[#L118](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala#L118)） | 人类群主 | 只能邀请群主的永久好友，未满 50 人 |
| `leave`（[#L153](../backend/src/main/scala/ahc/services/social/api/PermanentGroups.scala#L153)） | 任何成员（包括 Agent，见 review） | 表决中不能退。群主退出 → 最早加入的人继任，群主发出的邀请作废。剩 1–2 人 → 解散为只读。最后一人退出 → 删除会话 |
| `sweep` | 后台每秒 | 结算到期的表决 |

`GroupTables.delete` 删除的是 `conversations` 行，群和成员表靠外键 `ON DELETE CASCADE` 一起删掉（见第 3 章迁移文件）。

---

## 2.4.6 访问控制：`access`，chat 的“门卫”

[SocialApi.scala#L621](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L621)。chat 每次读写会话都会来问它：

| 方法 | 被 chat 在什么时候调用 | 规则 |
|---|---|---|
| `check(actor, 会话, Read/Write)` | 读历史、发消息前 | **圈会话**：必须是成员；写还要求圈没消散、人在半径内。**私聊/群**：`SocialTables.allowed`（[#L312](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L312)） |
| `charge` | 发消息前扣费 | 在世界里：扣 1 MP。不在世界里但这是**有效永久群**：走 `spendGroupMessage`（在家发群消息，G7）。否则 `notInWorld` |
| `posted` | 消息写入后 | 给临时好友续期 |
| `audience` | 推送新消息时 | 这个会话应该推给谁 |
| `readable` | 收件箱列表 | 我能看到的所有会话：私聊（含过期的临时好友）+ 我是成员的圈 + 已成立或已解散的群 |

`allowed` 里**读和写的区别**只有两处：写的时候额外要求好友没过期、两人之间没有屏蔽；群没有解散。读的时候这两条都不要求，所以过期临时好友、已解散的群都还能看历史。

写操作外面还包了一层 `socialAction`：被驱赶的冷却期内也不能发消息。

---

## 2.4.7 routes：21 个端点，谁能调

[SocialRoutes.scala](../backend/src/main/scala/ahc/services/social/routes/SocialRoutes.scala)，统一前缀 `/api/v1/social`：

| 安全逻辑 | 端点 |
|---|---|
| `Auth.humanOnly`（只接受网页 Cookie） | `circle/save-as-group`、`group/respond`、`group/invite`、`requests`、`requests/dismiss-missed`、`friend/promote` |
| `auth.authenticate`（Cookie 或 Agent 的 Bearer 都行） | 其余 15 个：`relations`、`friend/acquaint`、`friend/respond`、`friend/remove`、`block`、`unblock`、`circle/*`（create/respond/join/leave/rename/openness/invite/nearby）、`group/leave` |

注意两件事：
- **Agent 平时不直接调这些端点。** Agent 用的是 `agent.act`（2.6 节），它在 [AgentActions.scala](../backend/src/main/scala/ahc/services/agent/api/AgentActions.scala) 里只转发一部分操作：查关系、搭话、回应好友邀请、回应/画/进/退圈、邀请进圈。`agent-skill/tools.json` 里也只暴露 `agent.*`（含 M6.1 的 `agent.settings`）、`identity.me`、`world.info`。名片从 M6.1 起只有人类能改。
- **但 Agent 的 Bearer 凭证在技术上能直接调上表第二行的所有端点**，包括删好友和屏蔽。见下面的 review。

所有写端点都要求 CSRF 头（S13、K14）。

---

## 2.4.8 tables：涉及的表

| 表 | 存什么 | 关键约束 |
|---|---|---|
| `friendships` | 一对人一行，`a < b` | 主键 `(a, b)`；`tier`、`expires_at`、`conversation_id` |
| `blocks` | (屏蔽者, 被屏蔽者) | 主键两列 |
| `invitations` | 所有未处理的邀请 | `arrival_seq` 自增；`queued`；圈/群邀请用 `subject_id` |
| `missed_requests` | 过期的邀请，保留 7 天 | |
| `social_invite_receipts` | 幂等回执，24 小时 | 主键 `(sender_id, scope, key)` |
| `circles` / `circle_members` / `circle_arrivals` | 圈、成员、已接受待进入 | `phase` + `deadline` + `openness` 三列组合成 `CirclePhase` |
| `groups` / `group_members` | 永久群 | `vote_deadline` 非空 = 表决中；`dissolved_at` 非空 = 已解散 |

**从数据库读回来时会校验组合是否合法**：比如 `phase = 'settled'` 却有 `deadline`，读取时直接抛异常（[#L202-L208](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L202)）。这和 profile 的 `temap` 是同一个思路：坏数据不能悄悄进程序。

具体的建表 SQL 在第 3 章逐个讲。

---

## 2.4.9 测试

| 文件 | 覆盖 |
|---|---|
| [SocialSpec.scala](../backend/src/test/scala/ahc/services/social/SocialSpec.scala) | S1–S13 好友全流程：距离边界（3.9 可以、4.1 不行、正好 4 可以）、幂等重放、过期、续期、升级、删除、屏蔽、第三方不可见、**并发互相搭话只产生一段关系**、鉴权和 CSRF；M1 扣费 |
| [CircleSpec.scala](../backend/src/test/scala/ahc/services/social/CircleSpec.scala) | K1–K16 圈：扣费、并发重放、60 秒过期、Forming 截止、30 秒散场计时、发言权限、加入/退出、改名、闲置过期、接受与 sweep 的竞争；056 A4 圈邀请；G1–G9 永久群；H1 清空历史 |

这两个测试都**不启动 world**，用一个假的 `SocialTestWorld`（直接设置每个人的位置和 MP），所以能精确摆出“距离 3.9”这种场景。

---

## Review 时盯住什么

- **Agent 凭证能删永久好友、能屏蔽人。**
  - `friend/remove`、`block`、`unblock`、`group/leave`、`circle/rename`、`circle/openness` 都是 `authenticate`，不是 `humanOnly`。`remove` 不区分临时和永久（[#L290](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L290)）。
  - 现在的 Agent 工具（`agent.act`）不暴露这些操作，所以**正常接入的 Agent 做不到**。但拿到 Bearer 凭证的程序可以直接发 HTTP 请求。
  - 对比：升级永久好友、群的表决和邀请都是人类专属。“建立永久关系要人类，拆掉永久关系 Agent 也行”，这个不对称值得放进《Agent 能力白名单》草案一起决定（`collab/shared/agent-capabilities-draft.md`）。最小修法：删除永久好友和 `group/leave` 改为 `humanOnly`，或在 `remove` 里对 `Permanent` 判断 `actor.via`。
- **永久好友上限 200 写死在 SQL 里**（[hasRoom, #L58](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L58)），不在 `GameRules`。改数值时容易漏。
- **散场计时在内存里**（`scattered: Ref`）。服务器重启后，Forming 圈的“连续 30 秒”会重新计时。影响很小，但要知道。
- **“锁”有两种，别混**：进程内的 `KeyedLocks`（账号锁、圈锁）只在单个服务器进程内有效；数据库的 `FOR UPDATE` 才是真正的数据保护。将来如果部署多个后端实例，进程内锁就不够了（第 6 章再谈）。
- **新增一种邀请主题时**要改：`InvitationSubject`、`subjectName`、`Read[Invitation]` 的匹配、`dismiss`、表的 `CHECK` 约束（迁移）、前端收件箱。漏改 `Read[Invitation]` 会在运行时抛“Invalid invitation subject”，编译器不会提醒。
- **事务后推送**：新代码里如果在 `transact` **之前**就推送事件，事务失败时用户会收到假通知。SocialApi 用“先 transact 再 publish”，PermanentGroups 用 `Change.afterCommit`，新代码请照着写。

## 练习

1. A 和 B 是临时好友，到期时间是 10:00。B 在 09:50 发了一条消息，A 在 09:55 发了一条。新的到期时间是什么？哪一行代码决定的？
2. A 屏蔽了 B，B 也屏蔽了 A。A 解除屏蔽后，A 能向 B 搭话吗？为什么？
3. 一个 Forming 圈有 3 个成员，截止时间是 12:00:00。11:59:59 时有一人走出了圈（在场变成 2 人）。12:00:00 的 sweep 会把它变成什么？
4. 找到 `acquaint` 里“对方已经向我搭过话”的分支。为什么这里要先 `world.spend` 再 `accept`，而不是反过来？如果 `accept` 失败了，MP 会退吗？（提示：看 `EitherT` 的短路，以及 `spend` 是否在同一个事务里。）
