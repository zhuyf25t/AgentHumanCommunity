# 007 · 账号与会话：注册、登录、登出、`Auth.live`、CSRF

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-identity |
| 依赖 | 001（DONE：`Database.resource`、表 `accounts`、`human_sessions`、`agent_links`、`AppConfig`、`Main`）；016（DONE：契约集合必填、整数严格——本工单会重新导出契约）；000（DONE：`IdentityTypes`、`Actor`、`Auth.credentials`、`CommandError`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

浏览器能注册、登录、登出，拿到 HttpOnly 会话 Cookie；`GET identity/me` 用真实会话返回 `Actor(via = Human)`。所有写请求要求 `X-AHC-CSRF: 1`。请求体解码失败统一返回 `CommandError.Invalid`。

## 2. 背景与已定规则

- README §7.2（凭证种类决定 `Actor.via`；两种凭证同时出现 → `Invalid`）、§8.1（端点表）、§10（只存哈希；**密码用 PBKDF2-HMAC-SHA256，600 000 次，16 字节盐，格式 `pbkdf2-sha256$600000$<盐 b64>$<哈希 b64>`**）、§13.2（Cookie `HttpOnly; SameSite=Strict`，`Secure` 由配置决定；写请求要求 `X-AHC-CSRF: 1`）、决策 D-013。
- **会话**：32 字节 `SecureRandom` 随机数，base64url（无填充）作为 Cookie 值；库中只存其 SHA-256（`human_sessions.token_hash`）；有效期 30 天（`expires_at`），过期的会话视为不存在。
- **Agent 凭证分支**：`agent_links.token_hash` = SHA-256(Bearer 令牌)。命中 → `Actor(via = Agent)`。配对（生成令牌）是 M4，本工单只实现查询，测试中直接插入一行验证。
- **登录不泄露哪一项错**：邮箱不存在与密码错误都返回 `Unauthenticated`；邮箱不存在时也要做一次同等代价的 PBKDF2 计算（对一个固定的假哈希），避免时间差泄露账号是否存在。
- **默认名片不在本工单**：`player_cards` 属于 profile（工单 008）。
- `Email` 从不出现在公开接口中，但出现在 `identity/me` 的 `Actor.account` 里——那是本人自己的数据，可以。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/identity/objects/Requests.scala`（新建）
- `backend/src/main/scala/ahc/services/identity/objects/PasswordHash.scala`（新建）
- `backend/src/main/scala/ahc/services/identity/objects/SessionSecret.scala`（新建）
- `backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala`（新建）
- `backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala`（新建）
- `backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala`（追加端点；`me` 不变）
- `backend/src/main/scala/ahc/infrastructure/Auth.scala`（追加 `live`；`m0` 保留）
- `backend/src/main/scala/ahc/infrastructure/Csrf.scala`（新建）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`（新签名见 §4；装配 CSRF 与解码失败处理）
- `backend/src/main/scala/ahc/infrastructure/AppConfig.scala`（追加字段 `cookieSecure`）
- `backend/src/main/scala/ahc/Main.scala`（装配）
- `backend/src/test/scala/ahc/services/identity/objects/PasswordHashSpec.scala`（新建）
- `backend/src/test/scala/ahc/services/identity/IdentitySpec.scala`（新建：数据库 + HTTP 层）
- `contract/openapi.json`（重新导出）、`frontend/src/generated/**`（重新生成）
- `collab/shared/runbook.md`（追加：如何用 curl 走一遍注册登录）
- `collab/reports/007_rK.md`、`collab/reports/attachments/007/**`

不得修改：`IdentityTypes.scala`、`Actor.scala`、`V1__init.sql`（新列或新表需要时 → `BLOCKED`）、`frontend/src/infrastructure/contract.ts`、任何前端页面（011 负责）、`build.sbt`（不新增依赖）。

## 4. 冻结的类型与签名

```scala
package ahc.services.identity.objects
import ahc.services.identity.objects.IdentityTypes.*

final case class RegisterRequest(email: Email, password: Password, handle: Handle) derives Codec.AsObject, Schema // [FROZEN]
final case class LoginRequest(email: Email, password: Password) derives Codec.AsObject, Schema                    // [FROZEN]

object PasswordHash: // [FROZEN]
  val iterations: Int = 600_000
  /** 纯函数：给定盐计算存储串 "pbkdf2-sha256$<iterations>$<盐 b64>$<哈希 b64>"（标准 base64，带填充；哈希 32 字节）。 */
  def hash(password: Password, salt: Array[Byte], iterations: Int = iterations): String
  /** 16 字节 SecureRandom 盐。 */
  def create(password: Password): IO[String]
  /** 按存储串中的迭代次数重算并以常数时间比较；格式不对 → false。 */
  def verify(password: Password, stored: String): Boolean

object SessionSecret: // [FROZEN]
  /** 32 字节 SecureRandom，base64url 无填充。 */
  val generate: IO[SessionToken]
  def digest(token: SessionToken): Array[Byte]   // SHA-256
  def digest(token: AgentToken): Array[Byte]     // SHA-256
```

```scala
package ahc.services.identity.api

trait IdentityApi: // [FROZEN]
  /** 成功：新账号 + 新会话。邮箱或 handle 已存在 → Conflict("email") / Conflict("handle")。 */
  def register(request: RegisterRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  /** 成功：新会话。任何不匹配 → Unauthenticated。 */
  def login(request: LoginRequest): IO[Either[CommandError, (SessionToken, Actor)]]
  /** 删除该会话（不存在也成功）。 */
  def logout(token: SessionToken): IO[Unit]
  /** 凭证 → Actor：两者都有 → Invalid("credentials", …)；都没有或查不到 / 已过期 → Unauthenticated。 */
  def actorFor(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]

object IdentityApi:
  def live(xa: Transactor[IO]): IdentityApi // [FROZEN]
```

```scala
package ahc.infrastructure
object Auth:
  def live(identity: IdentityApi): Auth = identity.actorFor(_)   // [FROZEN]

final case class AppConfig(host: Host, port: Port, publicOrigin: String, db: DbConfig, cookieSecure: Boolean) // [FROZEN] AHC_COOKIE_SECURE，默认 false

object ApiRouter:
  def httpApp(auth: Auth, identity: IdentityApi, world: WorldApi, cookieSecure: Boolean): HttpApp[IO] // [FROZEN]
```

**端点**（`IdentityRoutes` 中，路径前缀 `api/v1/identity`）：

| 端点 | 输入 | 输出 | 标签 |
|---|---|---|---|
| `POST register` | `jsonBody[RegisterRequest]` | `setCookie("ahc_session")` + `jsonBody[Actor]` | `identity`（**不**带 `agent-tool`） |
| `POST login` | `jsonBody[LoginRequest]` | 同上 | `identity` |
| `POST logout` | `cookie[Option[SessionToken]]("ahc_session")` | `setCookie("ahc_session")`（清除：空值、`Max-Age=0`），204 无体 | `identity` |
| `GET me` | 不变 | 不变 | 不变 |

所有端点用 `CommandError.output` 作错误输出。Cookie 属性：`HttpOnly`、`SameSite=Strict`、`Path=/`、`Max-Age=2592000`（30 天）、`Secure` 当且仅当 `cookieSecure`。

## 5. 行为规格

| # | 场景 | 期望 |
|---|---|---|
| I1 | 注册合法新账号 | 200，`Actor(via = Human)`，`Set-Cookie` 属性如 §4；`accounts` 新增一行，`password_hash` 以 `pbkdf2-sha256$600000$` 开头且不含明文；`human_sessions` 新增一行，`token_hash` 为 32 字节且不等于 Cookie 值的字节 |
| I2 | 同一邮箱（大小写不同）再注册 | 409 `Conflict("email")` |
| I3 | 不同邮箱、同一 handle | 409 `Conflict("handle")` |
| I4 | 请求体不合法（邮箱格式错、handle 含大写、密码 7 位、缺字段、不是 JSON） | 400，响应体是 `CommandError.Invalid`（`field` 至少区分到"body"，`reason` 为人类可读文本）——**不是** tapir 的默认错误体 |
| I5 | 登录：正确 | 200 + 新会话 Cookie |
| I6 | 登录：密码错 / 邮箱不存在 | 都是 401 `Unauthenticated`，响应体相同 |
| I7 | `GET me` 带有效 Cookie | 200 `Actor(via = Human)` |
| I8 | `GET me` 不带凭证 / 带伪造或过期 Cookie | 401 `Unauthenticated` |
| I9 | `GET me` 同时带 Cookie 与 Bearer | 400 `Invalid("credentials", …)` |
| I10 | `GET me` 只带 Bearer，`agent_links` 中有对应哈希 | 200 `Actor(via = Agent)` |
| I11 | 登出后用旧 Cookie `GET me` | 401；`human_sessions` 中该行已删除；响应清除 Cookie |
| I12 | 任何 `POST`/`PUT`/`PATCH`/`DELETE` 到 `/api/` 不带 `X-AHC-CSRF: 1` | 403 `Forbidden("csrf")`，业务逻辑未执行（例如注册未写库）；`GET` 不受影响 |
| I13 | `PasswordHash`：同一密码两次 `create` 结果不同；`verify` 正确 / 错误密码；格式损坏 → false；用 `iterations = 1000` 的已知向量（盐全 0、密码 `"password123"`）得到的串在测试中写死，锁定格式 |

## 6. 禁止事项

- 不新增依赖；不改 `V1__init.sql`；不改前端页面与 `contract.ts`。
- 不在日志、错误信息、响应中出现密码、会话令牌或其哈希。
- 不实现配对、限流、邮箱验证（M4 / M6）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步若出现 `ERR_DLOPEN_FAILED`，允许在同一 T 上原样复跑一次并附两次输出（评审 015_r1 §4）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.identity.*"` | 全部通过，用例覆盖 I1–I13 | 用例名列表 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` | `openapi.json` 新增 3 个路径；`RegisterRequest`、`LoginRequest` 组件存在；`ContractSchemaSpec` 仍通过 | 路径与组件列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次 | 0；两次逐字节相同 | 哈希清单 |
| A5 | `npm run typecheck`；`npm test` | 0；全部通过 | 输出 |
| A6 | 空库启动 `sbt run` 与 `npm run dev`，**经 5173 代理**用 curl（cookie jar）走一遍：注册 → me → 不带 CSRF 头的登出 → 登出 → me → 错误密码登录 → 正确登录 → me | 依次 200、200(Human)、403、204、401、401、200、200；打印每步状态行、`Set-Cookie` 行（令牌值打码）与响应体 | `rK-curl.txt` |
| A7 | `psql` 查询 A6 账号的 `password_hash` 前缀与 `human_sessions` 行数 | 前缀 `pbkdf2-sha256$600000$`；登出后会话行数正确 | 输出（不打印完整哈希） |
| A8 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A9 | A8 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 回执头部写明受测提交 T 与干净工作区证明。
- 写明解码失败处理与 CSRF 中间件各自挂在哪一层，以及为什么 `GET` 不受影响。
