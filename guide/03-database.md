# 第 3 章 · 数据库：表、迁移、doobie、锁

> 第 2 章每个模块都有一节 tables，讲的是“这个模块怎么用它的表”。这一章换个角度：把**所有表放在一起看**，讲迁移文件怎么写、doobie 是什么、以及项目里用到的几种数据库锁。
>
> 对应 README：§7（数据模型）、§12（持久化）。代码：[db/migration/](../backend/src/main/resources/db/migration/)、[Database.scala](../backend/src/main/scala/ahc/infrastructure/Database.scala)、各模块的 `tables/*.scala`。

---

## 3.1 全部的表，按模块分

```
identity      accounts ─┬─ human_sessions      （网页登录）
                        ├─ agent_links         （Agent 凭证，一账号一个）
                        └─ pairing_codes       （配对码）
profile       player_cards                     （名片，没编辑过就没有这一行）
world         avatars                          （位置、托管、MP、HP、冷却的快照）
chat          conversations ─┬─ messages       （哈希链）
                             ├─ conversation_reads
                             └─ conversation_clears   （V6）
social        friendships, blocks
              invitations, missed_requests, social_invite_receipts   （V3）
              circles ─┬─ circle_members
                       └─ circle_arrivals                            （V3）
              groups ── group_members
```

**规则：一张表只属于一个模块，只有这个模块的 `tables/` 文件可以读写它。** 唯一的例外是外键：几乎所有表都引用 `accounts(id)`，私聊/圈/群都引用 `conversations(id)`。

---

## 3.2 迁移文件：V1–V6 逐个看

数据库结构的每一次变化都是一个 SQL 文件，文件名决定执行顺序。服务器启动时 Flyway 会检查哪些已经执行过、按顺序执行新的（[Database.scala#L11-L13](../backend/src/main/scala/ahc/infrastructure/Database.scala#L11)）。

| 文件 | 内容 | 来源 |
|---|---|---|
| [V1__init.sql](../backend/src/main/resources/db/migration/V1__init.sql) | 全部 16 张基础表 | M1–M3 |
| [V2__circle_keys.sql](../backend/src/main/resources/db/migration/V2__circle_keys.sql) | 圈的创建幂等键；“未消散的圈”的部分索引 | 工单 026 |
| [V3__request_inbox.sql](../backend/src/main/resources/db/migration/V3__request_inbox.sql) | 收件箱：`arrival_seq`、`queued`、`missed_requests`、`circle_arrivals`、`social_invite_receipts`，**加上一段数据迁移** | D-056 |
| [V4__group_votes.sql](../backend/src/main/resources/db/migration/V4__group_votes.sql) | 永久群表决：`vote_deadline`、`vote_needed`、`join_seq` | m5 |
| [V5__campus_identity.sql](../backend/src/main/resources/db/migration/V5__campus_identity.sql) | 名片的四个校园身份列，全部可空 | D-068 |
| [V6__history_clears.sql](../backend/src/main/resources/db/migration/V6__history_clears.sql) | “清空聊天记录”的 `conversation_clears`；群的 `dissolved_at` | 2026-12-08 主人反馈 |

### V1 里值得注意的约束

数据库约束是**最后一道防线**：就算代码有 bug，非法数据也写不进去。

| 约束 | 保证什么 |
|---|---|
| `friendships CHECK (a < b)` | 一对人只能存成一行 |
| `friendships CHECK ((tier = 'temporary') = (expires_at IS NOT NULL))` | 临时好友一定有到期时间，永久好友一定没有 |
| `messages CHECK ((author_kind = 'system') = (author_id IS NULL))` | 系统消息没有作者，玩家消息一定有作者 |
| `messages UNIQUE (author_id, idempotency_key)` | 同一个人的同一个幂等键只能对应一条消息 |
| `circles CHECK ((phase IN ('proposed','forming')) = (deadline IS NOT NULL))` | 只有这两个阶段有截止时间 |
| `circles CHECK ((phase = 'settled') = (openness IS NOT NULL))` | 只有黄圈有开放状态 |
| `invitations` 的两个**部分唯一索引** | 圈/群邀请：同一个人对同一个圈只有一条；好友邀请：同一对人同一主题只有一条 |

`(A) = (B)` 这种写法的意思是“A 和 B 同真同假”，比写两条 `IF … THEN …` 简洁。

### V3：结构迁移 + 数据迁移

V3 不只是加列，还**改造了已有的数据**（下半部分）：
- 旧的搭话邀请，把幂等键补写进新的回执表，保证升级前发出的请求重试时还能拿到原结果。
- 过期的、或者圈已消散的圈邀请，搬进 `missed_requests`。
- 圈邀请不再有自己的到期时间（`expires_at = NULL`，跟着圈走）。
- 每个收件人超过 20 个的邀请，标记为排队。

读这种迁移时要问：**升级那一刻正在进行中的数据会怎样？** V3 的注释把每一步的理由都写了。

### 迁移的铁律

- **已经执行过的迁移文件永远不能改。** `validateOnMigrate(true)` 会对比文件的校验和，改过就拒绝启动。要改结构，加一个 V7。
- `cleanDisabled(true)`：禁止 Flyway 的“清空整个数据库”命令，防止误操作。
- 新加的列要么可空，要么带默认值。否则已有的行没法满足 `NOT NULL`，迁移会失败。

---

## 3.3 doobie：Scala 怎么写 SQL

项目用 [doobie](https://tpolecat.github.io/doobie/) 访问数据库。它不是 ORM，**SQL 是手写的**，doobie 负责参数绑定、结果映射和事务。

### 写一条查询

```scala
def blocked(x: AccountId, y: AccountId): ConnectionIO[Boolean] =
  sql"""SELECT EXISTS (SELECT 1 FROM blocks
        WHERE (blocker_id = ${x.value} AND blocked_id = ${y.value})
           OR (blocker_id = ${y.value} AND blocked_id = ${x.value}))""".query[Boolean].unique
```

- `sql"…${x}…"` 看起来像字符串拼接，**其实不是**：`${…}` 会变成 `?` 占位符，值单独传给数据库。所以**不存在 SQL 注入**。
- `fr"…"` 是 SQL 片段，可以用 `++` 拼起来（SocialTables 里大量使用，比如 `pair(x, y)`）。
- `.query[T]` 把每一行映射成 `T`；`.unique` 要求恰好一行，`.option` 是零或一行，`.to[List]` 是多行。
- `.update.run` 执行写操作，返回影响的行数。

### `ConnectionIO` 和 `IO`

- `ConnectionIO[A]`：一个**还没执行的**数据库操作。可以用 `for` 把好几个组合起来。
- `.transact(xa)`：把它放进**一个事务**里执行，变成 `IO[A]`。成功就提交，出错就回滚。
- 所以“哪些操作在同一个事务里”看的是 `.transact(xa)` 包住了什么。比如 [SocialApi.accept](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L260)：`(save *> close *> receipt).transact(xa)`，三个写操作一起成功或一起失败。

### 读出来的值也要校验

```scala
private given Get[DisplayName] = Get[String].temap(DisplayName.parse)
```

`Get` 告诉 doobie 怎么把一列变成 Scala 类型。`temap` 的意思是“先读成 `String`，再过一遍 `parse`，失败就报错”。这样数据库里的脏数据会在读取时就暴露出来，不会混进程序（profile、social、chat 都这样做）。

### 连接池

[Database.scala#L15-L20](../backend/src/main/scala/ahc/infrastructure/Database.scala#L15)：HikariCP 连接池，**最多 10 个连接**。同时进行的事务最多 10 个，第 11 个会等。2 核 4G 的机器上这个数是合适的；上线后要根据数据库机器调。

---

## 3.4 锁：项目里用到的四种

并发是这个项目最容易出 bug 的地方。下面四种锁都出现在代码里，review 时要能认出来。

| 锁 | 写法 | 例子 | 作用范围 |
|---|---|---|---|
| **行锁** | `SELECT … FOR UPDATE` | 发消息前锁会话行（[ChatTables#L90](../backend/src/main/scala/ahc/services/chat/tables/ChatTables.scala#L90)）；改圈前锁圈行（`lockCircle`）；改群前锁群行 | 事务结束时释放。其他事务想锁同一行要等 |
| **弱一点的行锁** | `FOR NO KEY UPDATE` | 整理收件箱前锁收件人的 `accounts` 行（[lockInbox](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L99)） | 和 `FOR UPDATE` 类似，但不挡住“插入引用这一行的外键” |
| **咨询锁** | `pg_advisory_xact_lock(hash)` | 同一作者 + 幂等键的消息（[ChatApi#L107](../backend/src/main/scala/ahc/services/chat/api/ChatApi.scala#L107)） | 锁的不是某一行，而是一个“名字”。适合锁一个还不存在的东西 |
| **进程内锁** | `KeyedLocks.withKey(k)` | 账号锁、圈锁、会话锁、Gateway 账号锁 | 只在**这个服务器进程**里有效，和数据库无关 |

**为什么有了数据库锁还要进程内锁？** 两者管的事不一样：
- 数据库锁保证**数据正确**（序号不重复、名额不超）。
- 进程内锁保证**事务之外的事情的顺序**：推送事件、写内存状态（world 的位置、MP）。这些不在数据库事务里，数据库锁管不到。

**默认隔离级别是 READ COMMITTED**：每条语句都能看到别的事务**已提交**的修改。所以代码里常见“先锁行，再用新语句重新读”（[lockCircle 的注释](../backend/src/main/scala/ahc/services/social/tables/SocialTables.scala#L222)）：加锁之后再读，才能保证读到的是最新的。

**加锁顺序要固定**，否则会死锁：
- 两个账号：按 UUID 字符串顺序（`withPair`、world 的 repel）。
- 邀请：`ORDER BY from_id, to_id, subject, subject_id FOR UPDATE`（[block, #L313](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L313)）。
- 跨模块：Gateway 锁 → world 锁，反过来从不发生。

---

## 3.5 内存里的状态 vs 数据库里的状态

不是所有状态都在数据库里。这张表帮你判断“重启后什么会丢”：

| 状态 | 在哪 | 重启后 |
|---|---|---|
| 账号、名片、好友、消息、圈、群、邀请 | 数据库 | 保留 |
| 角色位置、MP、HP、冷却 | world 内存，**每 30 秒**快照到 `avatars` | 最多丢 30 秒的变化 |
| 正在走的路线、身体模式 | world 内存 | 丢失，角色停下 |
| 标签页、连接、闸门 | Gateway 内存 | 丢失，浏览器自动重连后重建 |
| Agent 信箱、待答请示 | agent 内存 | 丢失（见 2.6 review） |
| 圈的“连续散场计时” | social 内存 | 重新计时 |
| 限流令牌桶 | 内存 | 重置（重启后可以多发一批请求） |

---

## 3.6 怎么亲手看数据库

开发时连外部 PostgreSQL（默认 `localhost:5432/ahc`）：

```powershell
psql -h localhost -U ahc -d ahc
```

几条有用的查询：

```sql
\dt                                              -- 所有表
SELECT version, description FROM flyway_schema_history;   -- 执行过哪些迁移
SELECT handle, created_at FROM accounts ORDER BY created_at DESC LIMIT 10;
SELECT seq, author_kind, left(body, 20) FROM messages WHERE conversation_id = '…' ORDER BY seq;
```

局域网包用的是嵌入式 PostgreSQL（[LanDatabase.scala](../backend/src/main/scala/ahc/infrastructure/LanDatabase.scala)），数据在本机的数据目录里，端口每次启动随机分配，不方便直接连。想看数据时用开发环境。

---

## Review 时盯住什么

- **`messages.author_id … ON DELETE RESTRICT`**：发过消息的账号**删不掉**（数据库会拒绝）。现在没有“注销账号”功能，所以没问题。将来做注销时要先决定：消息保留并匿名化，还是一起删（会破坏其他人那边的哈希链）。
- **有几张表只增不减：**
  - `human_sessions`、`pairing_codes`：过期的行没有清理（2.1 review 提过）。
  - 已消散的圈、过期的临时好友：会话和消息都保留，这是有意的（可以读历史），但长期会增长。
  - `conversation_clears` 只是隐藏，消息本身不删。
  上线前要有一个清理策略，至少对会话令牌和配对码。
- **新迁移文件的检查清单：** 文件名版本号连续；新列可空或有默认值；有没有需要“升级那一刻”处理的已有数据（参考 V3）；对应模块的 `tables/*.scala` 的 SELECT 和 INSERT 都改了；`Read`/`Get` 的映射改了。
- **新 SQL 的检查清单：** 是用 `sql"…${…}"` 而不是字符串拼接；`LIKE` 的地方有没有考虑 `%` 和 `_`（profile 用了 `position`）；多行加锁有没有固定顺序；`.transact` 包住的范围对不对。

## 练习

1. 在 V1 里找到 `invitations_pair_subject_idx`。为什么它是“部分”索引（带 `WHERE subject IN ('acquaint','promote')`）？如果去掉 `WHERE` 会怎样？
2. V4 给 `group_members` 加了 `join_seq bigserial`。注释说是为了什么？`joined_at` 为什么不够？
3. 假设服务器在 12:00:20 崩溃，上一次快照在 12:00:00。一个人 12:00:10 发了一条消息（扣 1 MP）。重启后，消息在吗？MP 是扣过的还是没扣过的？
4. 找一个使用 `FOR UPDATE` 的地方，说出“如果去掉它，什么并发场景会出错”。
