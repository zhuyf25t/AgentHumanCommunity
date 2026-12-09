# 第 2.1 章 · identity：账号、会话、Agent 配对

> identity 回答一个问题：**这个请求是谁发的，是他本人还是他的 Agent？** 它是依赖链的最底层，不依赖任何其他模块。
>
> 对应 README：§7.2（identity 类型）、§8.1（identity API）、§12.1（Agent 接入流程）。

文件一览（共约 520 行）：

| 层 | 文件 | 行数 |
|---|---|---|
| objects | [IdentityTypes.scala](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala)、[Actor.scala](../backend/src/main/scala/ahc/services/identity/objects/Actor.scala)、[Requests.scala](../backend/src/main/scala/ahc/services/identity/objects/Requests.scala)、[PasswordHash.scala](../backend/src/main/scala/ahc/services/identity/objects/PasswordHash.scala)、[SessionSecret.scala](../backend/src/main/scala/ahc/services/identity/objects/SessionSecret.scala) | 78 + 22 + 24 + 55 + 38 |
| api | [IdentityApi.scala](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala) | 103 |
| routes | [IdentityRoutes.scala](../backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala) | 109 |
| tables | [IdentityTables.scala](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala) | 91 |
| 认证（在 infrastructure） | [Auth.scala](../backend/src/main/scala/ahc/infrastructure/Auth.scala) | 59 |

---

## 2.1.1 objects：先看类型

### 核心二分：`ActorKind` 和 `Actor`

[Actor.scala](../backend/src/main/scala/ahc/services/identity/objects/Actor.scala)：

```scala
enum ActorKind: case Human, Agent
final case class Account(id: AccountId, email: Email, handle: Handle)
final case class Actor(account: Account, via: ActorKind)
```

- `Actor` = “哪个账号” + “这次请求用的是哪种凭证”。
- **同一个账号可以同时有人类请求和 Agent 请求**：你在浏览器里，你的 Agent 也在跑。所以字段叫 `via`（经由），不叫 `kind`。
- 全项目只有这一个“人 / Agent”二分。消息作者标签、托管设置用的都是它，不另造类型。

### 不透明类型：每个字符串都有自己的类型

[IdentityTypes.scala](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala) 里定义了 7 个 opaque type，每个都只能经由 `parse` 构造：

| 类型 | 规则 | 行 |
|---|---|---|
| `AccountId` | UUID | [#L13](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L13) |
| `Email` | 去空格、转小写、≤254 字符、形如 `a@b.c`。只用于登录，从不出现在公开接口 | [#L22](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L22) |
| `Handle` | 3–20 位小写字母、数字、下划线。公开的唯一昵称 | [#L33](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L33) |
| `Password` | 8–128 字符。**编码方向输出空串**（[#L50](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L50)），所以就算误把它放进响应，也不会泄露 | [#L45](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L45) |
| `SessionToken` | 浏览器会话凭证（放在 Cookie 里） | [#L54](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L54) |
| `AgentToken` | Agent 凭证（放在 `Authorization: Bearer` 头里） | [#L61](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L61) |
| `PairingCode` | 8 位，大写字母和 2–9（去掉了容易看错的 0/1/O/I），输入时自动转大写 | [#L70](../backend/src/main/scala/ahc/services/identity/objects/IdentityTypes.scala#L70) |

**为什么 `SessionToken` 和 `AgentToken` 必须是两个类型？** 运行时它们都是字符串，但类型不同，编译器就不允许把一个当另一个用。凭证种类决定了 `Actor.via`，也就决定了“这条消息是人发的还是 Agent 发的”。README 称这是**整个项目最重要的一条类型安全保证**。

### 请求类型都脱敏了

[Requests.scala](../backend/src/main/scala/ahc/services/identity/objects/Requests.scala) 里每个含秘密的类型都重写了 `toString`，例如 `"LoginRequest(<redacted>)"`。这样就算某处不小心把它打进日志，也只会看到 `<redacted>`。

### 两个纯工具：密码哈希和随机凭证

**[PasswordHash.scala](../backend/src/main/scala/ahc/services/identity/objects/PasswordHash.scala)**：
- 用 PBKDF2-SHA256，迭代 **60 万次**，16 字节随机盐。存储格式 `pbkdf2-sha256$600000$盐$哈希`。
- 迭代次数故意设得很高：数据库泄露后，攻击者每猜一个密码都要算 60 万次哈希。
- `verify` 用 `MessageDigest.isEqual` 比较（[#L52](../backend/src/main/scala/ahc/services/identity/objects/PasswordHash.scala#L52)）。它是**常数时间**比较，不会因为前几个字节对上了就提前返回，从而不泄露“猜对了几位”。

**[SessionSecret.scala](../backend/src/main/scala/ahc/services/identity/objects/SessionSecret.scala)**：
- 会话和 Agent 凭证都是 32 字节的安全随机数，Base64URL 编码。
- `digest` 对凭证做 SHA-256。**数据库里只存摘要，不存凭证本身。**
- 配对码同理，只存摘要。

---

## 2.1.2 api：八个操作

[IdentityApi.scala#L16-L24](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L16) 是这个模块对外的全部能力：

| 方法 | 做什么 | 要点 |
|---|---|---|
| `register` | 注册并直接登录 | 哈希密码 → 生成会话凭证 → 写账号和会话（同一个事务）。邮箱或 handle 重复时返回 `Conflict("email" / "handle")` |
| `login` | 登录 | 见下面“防时间侧信道” |
| `logout` | 删除这个会话 | 重复登出也不报错 |
| `actorFor` | **凭证 → Actor**，被 `Auth` 调用 | 见 2.1.4 |
| `issuePairingCode` | 生成配对码 | 新码签发后旧码立即作废；30 分钟有效（M6.1 起，原为 10 分钟） |
| `pair` | 用配对码换 Agent 凭证 | 码只能用一次；同一账号**只能有一个 Agent**，新配对会顶掉旧凭证 |
| `revokeAgent` | 吊销 Agent 凭证 | |
| `agentLink` | 查询是否已配对、何时配对 | 给「我的 Agent」页面用 |

**防时间侧信道**（[#L46-L57](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L46)）：
- 邮箱不存在时，如果直接返回“失败”，响应会比“邮箱存在但密码错”快很多（后者要算 60 万次哈希）。攻击者靠计时就能知道哪些邮箱注册过。
- 所以邮箱不存在时，代码也拿一个假哈希 `dummyHash`（[#L28](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L28)）算一遍，然后返回**完全一样的** `Unauthenticated`。测试 I6 专门检查这一点。

**随机值碰撞重试**（[#L31-L34](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L31)）：
- 配对码只有 8 位，两个人恰好抽到同一个码的概率很小，但不为零。
- 数据库主键会拒绝重复（SQL 状态码 23505），这时整个事务回滚，再抽一次。

---

## 2.1.3 tables：SQL 和并发

[IdentityTables.scala](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala) 对应四张表（建表语句在 [V1__init.sql#L3-L27](../backend/src/main/resources/db/migration/V1__init.sql#L3)）：

| 表 | 主键 | 存什么 |
|---|---|---|
| `accounts` | `id` | 邮箱（`citext` 类型，比较时不分大小写）、handle、密码哈希 |
| `human_sessions` | `token_hash` | 会话凭证的摘要、账号、过期时间（30 天） |
| `agent_links` | `account_id` | **每个账号最多一行**，所以一个账号只能有一个 Agent |
| `pairing_codes` | `code_hash` | 配对码摘要、账号、过期时间（10 分钟） |

所有外键都是 `ON DELETE CASCADE`：删账号时，它的会话、Agent 凭证、配对码一起删掉。

值得细读的三段 SQL：
1. **注册**（[#L20-L32](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala#L20)）：先 `INSERT … ON CONFLICT DO NOTHING`。没插进去，再查一次是邮箱还是 handle 冲突，返回具体原因。两个人同时注册同一个 handle 时，数据库的唯一约束保证只有一个成功。
2. **消耗配对码**（[#L68-L78](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala#L68)）：先锁住账号行（`FOR NO KEY UPDATE`），再 `DELETE … RETURNING`。签发、消耗、吊销三个操作都先锁同一个账号行，所以它们会排队执行，不会出现“码刚被替换，旧码却还被用掉了”的情况。
3. **轮换 Agent 凭证**（[#L80-L85](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala#L80)）：`INSERT … ON CONFLICT (account_id) DO UPDATE`，一条语句完成“没有就插入，有就替换”。旧凭证立即失效。

---

## 2.1.4 routes 与 Auth：凭证怎样变成 Actor

### 端点

[IdentityRoutes.scala](../backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala) 定义了 8 个端点：

| 端点 | 谁能调 | 备注 |
|---|---|---|
| `GET /identity/me` | 人或 Agent | 唯一带 `agent-tool` 标签的，Agent 用它确认身份。闸门关着也能调 |
| `POST /identity/register`、`/login` | 任何人 | 成功时通过 `Set-Cookie` 下发会话 |
| `POST /identity/logout` | 任何人 | 清 Cookie |
| `POST /identity/pairing-code` | **只限人类** | 响应带 `Cache-Control: no-store`，防止浏览器或代理缓存配对码 |
| `POST /identity/agent/pair` | 任何人（凭配对码） | 凭证**只返回这一次** |
| `POST /identity/agent/revoke`、`GET /identity/agent` | 只限人类 | |

**Cookie 的属性**（[#L90-L92](../backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala#L90)），第 6 章会详细解释每一项：
- `HttpOnly`：网页里的 JavaScript 读不到它，即使页面被注入了恶意脚本也偷不走。
- `SameSite=Strict`（局域网模式是 `Lax`）：别的网站发起的请求不会带上它。
- `Secure`：线上只在 HTTPS 下发送。
- `Max-Age` 30 天，和数据库里的过期时间一致。

### Auth：所有需要登录的端点都经过这里

[Auth.scala](../backend/src/main/scala/ahc/infrastructure/Auth.scala)：

1. **取凭证**（[#L24-L25](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L24)）：同时尝试读 Cookie `ahc_session` 和 `Authorization: Bearer`，得到一对 `(Option, Option)`。
2. **凭证 → Actor**（[IdentityApi.scala#L62-L71](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L62)），四种情况：
   - 两个都有 → `Invalid("credentials")`。**不猜**调用者想用哪个身份。
   - 都没有 → `Unauthenticated`。
   - 只有 Cookie → 查 `human_sessions`（未过期的）→ `Actor(账号, Human)`。
   - 只有 Bearer → 查 `agent_links` → `Actor(账号, Agent)`。
3. **限流 + Agent 闸门**（[#L28-L40](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L28)）：
   - 扣这个 `(账号, 凭证种类)` 的令牌。
   - 如果是 Agent，先告诉网关“这个 Agent 刚出现过”（Agent 在线状态就是这样维持的），再检查**闸门**。闸门关着（比如主人没有开着网页）就返回 `Paused(blockers)`，业务逻辑根本不会执行。
4. **两种入口**：
   - `authenticate`：闸门必须开着。绝大多数端点用这个。
   - `identify`：不管闸门。只给 `/identity/me` 和“人类专用”端点用，让 Agent 在闸门关着时也能确认自己是谁。
5. **身份过滤器**：`agentOnly`、`humanOnly`（[#L54-L59](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L54)）。比如配对码只能由人类生成，Agent 调用会得到 `Forbidden("humanOnly")`。

---

## 2.1.5 测试在保证什么

| 测试文件 | 保证 |
|---|---|
| [IdentitySpec.scala](../backend/src/test/scala/ahc/services/identity/IdentitySpec.scala)（I1–I12） | 注册创建 30 天会话，**库里只有摘要**；邮箱大小写不敏感；**错误密码和不存在的邮箱返回完全相同的响应**（I6）；Cookie 和 Bearer 同时出现返回 Invalid（I9）；所有写请求没有 CSRF 头一律拒绝，而且**拒绝发生在写库之前**（I12） |
| [PairingSpec.scala](../backend/src/test/scala/ahc/services/identity/PairingSpec.scala)（P1–P13） | 配对码一次性、过期、被新码替换；人类专用端点先检查凭证种类再改状态（P9）；**日志里不出现配对码和 Agent 凭证明文**（P12）；删除账号时级联删除（P13） |
| [PasswordHashSpec.scala](../backend/src/test/scala/ahc/services/identity/objects/PasswordHashSpec.scala) | 和标准测试向量对得上；每次的盐都不同；格式不对的记录验证失败 |

---

## Review 时盯住什么

- **新端点用的是 `authenticate` 还是 `identify`？** 用了 `identify`，Agent 在闸门关着时也能调用。这必须是有意为之。
- **新端点该不该限定 `humanOnly`？** 凡是“永久性”的操作（加永久好友、配对、吊销），都应该只允许人类本人做。
- **任何新的秘密值**（凭证、码）：库里存的是不是摘要？`toString` 脱敏了吗？响应是否加了 `no-store`？
- **观察到的小问题（不急）：**
  - 过期的 `human_sessions` 行和过期的配对码**没有定期清理**。查询时会按 `expires_at` 过滤，所以不影响正确性，只是表会慢慢变大。将来可以加进 `Main` 里的某个后台循环。
  - Agent 凭证**没有过期时间**，只能由主人吊销或重新配对替换。这是设计如此（README §12.1），但上线前值得再想一想。

## 练习

1. 你的 Agent 凭证泄露了，别人拿到它能做什么、不能做什么？（提示：看哪些端点是 `humanOnly`。）
2. 在 [IdentityTables.scala](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala) 里找到：为什么 `rotateAgentToken` 要带 `WHERE agent_links.token_hash <> EXCLUDED.token_hash`？返回 `false` 时 api 层做了什么？
3. 有人同时在两个浏览器标签页里点“生成配对码”，最后哪个码有效？是哪段代码保证的？
