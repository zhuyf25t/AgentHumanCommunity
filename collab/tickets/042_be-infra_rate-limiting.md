# 042 · 请求限流：按 (账号, 凭证种类) 与按 IP 的令牌桶（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-infra |
| 依赖 | **036 DONE**（契约链 031 → 032 → 037 → 034 → 036 → 042 的最后一张；共用 `Auth.scala`、`ApiRouter.scala`、`Main.scala`）；031 ✔（`agent/pair`）；032 ✔（`Auth.resolve`：认证 → `agentSeen` → 闸门）；037 ✔（`ToolManifest` 的错误分支推导、`notice`）；[D-021](../shared/decisions.md)、[D-022](../shared/decisions.md)、[D-026](../shared/decisions.md) |
| 契约 | 预期 **`openapi.json` 与 WS 契约不变**（`CommandError.output` 的 `default` 响应已覆盖 429；037 的清单已为每个用 `CommandError.output` 的工具列出 `429 [Cooldown, RateLimited]`）。`agent-skill/tools.json` 只在顶部 `notice` 追加一句限流说明（§2.6） |
| 版本 | v1（2026-12-01）。**036 DONE 之前不得领取** |

## 1. 目标

按 README §13（"限流：`RateLimiter` 按 (账号, ActorKind) 令牌桶。初值：Agent 平均 1 次/秒、突发 5；人类 HTTP 5 次/秒；WS 15 帧/秒；未登录端点（注册/登录/配对）按 IP 每分钟 10 次"）实现服务器端限流，超出 → 429 `RateLimited(retryAfterMs)`。重点堵住 D-022 留下的窗口：`identity/agent/pair` 无需登录，8 位配对码在此之前可被无限次猜测。WS 的每连接 15 帧/秒已由 010 实现，本工单不动。

## 2. 规则

### 2.1 桶与数值

| 键 | 平均速率 | 突发（桶容量） | 适用 |
|---|---|---|---|
| `(account, Agent)` | 1 次/秒 | 5 | Agent 凭证认证成功的每个请求 |
| `(account, Human)` | 5 次/秒 | 20（见 §9） | 浏览器会话认证成功的每个请求 |
| `ip` | 10 次/分钟（每 6 秒补 1） | 10 | `POST identity/register`、`POST identity/login`、`POST identity/agent/pair`，三者**共用**同一个按 IP 的桶 |

- 令牌桶：容量 `burst`，按 `rate` 连续补充；一个请求消耗 1 个令牌，不足时拒绝且**不消耗**。`retryAfterMs = ceil((1 − 当前令牌) / rate × 1000)`，至少 1。
- 同一账号的人类与 Agent 是**不同**的桶；同一账号多个浏览器标签页共用人类桶。
- `agent/observe` 的长轮询按"一次请求"计 1 个令牌，挂起期间不再计（自然满足，因为限流只在请求进入时判断一次）。
- 数值放在新建的内部类型 `RateLimits`（`infrastructure/RateLimiter.scala`），**不**放进 `GameRules`（`GameRules` 冻结且导出进契约）。`RateLimits.default` 取上表；`AppConfig` 只追加一个可选环境变量 `AHC_RATE_UNAUTH_PER_MIN`（默认 10，见 §9 第 2 条），其余数值不开放配置。

### 2.2 已认证请求的接入点与顺序

在 `Auth.live` 的 `resolve` 中，**认证成功之后**：

1. `identity.actorFor` 认证（失败 → 401，不消耗令牌、不记 seen）；
2. 若为 Agent：`gateway.agentSeen`（**照常记 seen**——被限流的请求也证明 Agent 在线，不能因限流制造 `AgentOffline`）；
3. **限流**：`limiter.take((account, via))`，不足 → 429 `RateLimited(retryAfterMs)`；
4. `authenticate` 再判闸门（423）；`identify` 直接放行；`humanOnly` / `agentOnly`（036）在 `identify` 之后再判 403。

因此：429 先于 403 与 423。理由：限流是对"请求速率"的约束，与该请求最终能否被受理无关；被闸门挡住或调用了 H 端点的 Agent 若不计入令牌，就可以无成本地高频重试（SKILL 要求闸门关闭时每 30 秒查一次 `agent.gate`）。`identity/me` 与 `agent/gate` 同样计入。

- `Auth.live` 追加参数 `limiter: RateLimiter = RateLimiter.unlimited`（显式修改冻结签名；默认值使已有 12 个 Spec 的装配无需修改）。`Auth.m0` 不变。
- 人类与 Agent 在凭证缺失 / 无效时得到 401，不经限流（没有可用的账号键）。

### 2.3 未登录端点（按 IP）

- 新建 http4s 中间件 `RateLimit.unauthenticated(limiter)(app)`（与 `Csrf` 同一层次），只匹配 `POST /api/v1/identity/register`、`/login`、`/agent/pair` 三个路径；在 `ApiRouter.httpApp` 中包在 `Csrf` **外面**——每一次尝试都计数，包括缺 CSRF 头、请求体不合法的请求（防止用畸形请求绕过）。超出 → 429，响应体为 `CommandError.RateLimited(retryAfterMs)` 的 JSON，与 `Csrf` 的 403 写法相同。
- 客户端 IP 取 `request.remote`（Ember 的连接对端地址）的主机部分；没有对端地址时用固定键 `"unknown"`（共用一桶）。**不信任 `X-Forwarded-For` / `Forwarded`**：M4 只在本机运行，直接连接；M6 放到反向代理之后时，所有请求的对端都是代理，届时必须配置"可信代理 + 转发头"，否则按 IP 的限流会退化为全局限流（写进回执的"后续注意"，本工单不实现）。
- `world/info`、`agent/tools`（公开、只读、内容固定）与 `/ws` 升级不限流。
- `ApiRouter.httpApp` 追加参数 `limiter: RateLimiter = RateLimiter.unlimited`（显式修改冻结签名，默认值不影响已有调用）。

### 2.4 内存与淘汰

- 桶存在一个 `Ref[Map[Key, Bucket]]` 中，`take` 用 `Ref.modify` 原子完成"补充 → 判断 → 扣减"，并发请求不会多放行。
- 淘汰：`RateLimiter.prune` 删除"按当前时间补满"的桶（与不存在等价，删除不改变行为）；`Main` 每 60 秒调用一次。另设硬上限 100 000 个键：超出时 `take` 先同步 `prune` 一次；仍超出时拒绝**新**键（返回 429，`retryAfterMs` = 1000）并计数告警，已有键不受影响。
- 时钟注入：`RateLimiter.live(limits, clock: IO[Timestamp])`；测试用 `Ref` 控制时钟，**不 sleep**。

### 2.5 不在本工单

- WS 帧限流（010 已有）；MP 本身的反刷屏作用不变。
- 公开端点、`/ws` 的连接数限制；可信代理与转发头（M6）；限流压测与调参（M6）。
- 前端对 429 的显示（现有 `socialErrorText` 已映射"操作太频繁，请稍后再试"）。

### 2.6 契约与工具清单

- `CommandError.output` 已在每个使用它的端点上以 `default` 响应声明全部错误分支，所以 **`openapi.json` 与 `ws-frames.schema.json` 预期逐字节不变**；若导出有任何差异，回执逐项说明原因。
- `ToolManifest.notice` 末尾追加一句（措辞放在 `AgentText` 或 `ToolManifest` 内，二选一，回执说明）：
  > 请求过快会返回 429 RateLimited(retryAfterMs)：Agent 凭证平均每秒 1 次、突发 5 次，请等待 retryAfterMs 毫秒后再试；挂起中的 agent.observe 只计一次。
- 按 [D-026](../shared/decisions.md)：工具名、工具集合、各工具的 `errors` **不变**；`ContractToolsSpec` 只允许**追加**一条断言（`notice` 含 "429" 与 "retryAfterMs"）并在 T10 的基线说明中注明 042 只改 `notice`；不删改其他断言。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/infrastructure/RateLimiter.scala`（新建：§4.1 的 `RateLimits`、`RateLimiter`、`RateLimit.unauthenticated` 中间件）
- `backend/src/main/scala/ahc/infrastructure/Auth.scala`（`live` 追加 `limiter` 参数，`resolve` 按 §2.2 接入；其余不变）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`（`httpApp` 追加 `limiter` 参数并包上 §2.3 的中间件）
- `backend/src/main/scala/ahc/infrastructure/AppConfig.scala`（只追加 `AHC_RATE_UNAUTH_PER_MIN` 的读取与一个字段；已有字段不改）
- `backend/src/main/scala/ahc/infrastructure/ToolManifest.scala` 或 `backend/src/main/scala/ahc/shared/AgentText.scala`（只追加 §2.6 的一句）
- `backend/src/main/scala/ahc/Main.scala`（创建 `RateLimiter`、每 60 秒 `prune`、传给 `Auth.live` 与 `ApiRouter.httpApp`）
- 测试：`backend/src/test/scala/ahc/infrastructure/RateLimiterSpec.scala`（新建）、`backend/src/test/scala/ahc/infrastructure/RateLimitHttpSpec.scala`（新建，经 `ApiRouter.httpApp` 走 HTTP）；`ContractToolsSpec.scala`（只按 §2.6 追加）。其余 Spec **不改**（默认参数为 `unlimited`）
- `agent-skill/tools.json`（生成物）
- `collab/shared/runbook.md`（只追加：浏览器回归时设置 `AHC_RATE_UNAUTH_PER_MIN` 的方法与理由，见 §9 第 2 条）
- `collab/reports/042_rK.md`、`collab/reports/attachments/042/**`

不得修改：`CommandError.scala`、`Csrf.scala`、`HttpServer.scala`、`IdentityRoutes.scala` 及所有 `*Routes.scala`、`Gateway.scala`、`IdentityApi.scala`、`GameRules.scala`、迁移、`contract/**`（预期不变）、`frontend/**`。

## 4. 冻结的类型与签名

### 4.1 `infrastructure/RateLimiter.scala`

```scala
package ahc.infrastructure

/** 令牌桶参数：rate = 每秒补充的令牌数，burst = 桶容量。 */
final case class Bucket(rate: Double, burst: Int) // [FROZEN]

final case class RateLimits(agent: Bucket, human: Bucket, unauthenticated: Bucket) // [FROZEN]
object RateLimits:
  val default: RateLimits = RateLimits(
    agent = Bucket(1.0, 5),
    human = Bucket(5.0, 20),
    unauthenticated = Bucket(10.0 / 60.0, 10)
  ) // [FROZEN]

enum RateKey: // [FROZEN]
  case Account(account: AccountId, via: ActorKind)
  case Ip(address: String)

trait RateLimiter: // [FROZEN]
  /** 原子地补充并尝试消耗 1 个令牌；Left(RateLimited(retryAfterMs)) 时不消耗。 */
  def take(key: RateKey): IO[Either[CommandError, Unit]]
  /** 删除已补满的桶；返回删除数。 */
  def prune: IO[Int]
  def size: IO[Int]

object RateLimiter:
  def live(limits: RateLimits, clock: IO[Timestamp] = Timestamp.now, maxKeys: Int = 100_000): IO[RateLimiter] // [FROZEN]
  val unlimited: RateLimiter // [FROZEN] 总是放行

object RateLimit:
  /** 只对 POST /api/v1/identity/{register,login,agent/pair} 按对端 IP 限流；其余请求原样放行。 */
  def unauthenticated(limiter: RateLimiter)(app: HttpApp[IO]): HttpApp[IO] // [FROZEN]
```

### 4.2 签名变更（显式修改冻结签名）

```scala
object Auth:
  def live(identity: IdentityApi, gateway: Gateway, limiter: RateLimiter = RateLimiter.unlimited): Auth // [FROZEN]

object ApiRouter:
  def httpApp(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi, gateway: Gateway, chat: ChatApi,
      social: SocialApi, cookieSecure: Boolean, publicOrigin: String,
      limiter: RateLimiter = RateLimiter.unlimited): WebSocketBuilder2[IO] => HttpApp[IO] // [FROZEN]
  // 036 若已为 httpApp 追加 agent: AgentApi，limiter 放在其后、作为最后一个参数。
```

## 5. 行为规格（`RateLimiterSpec` 用可控时钟；`RateLimitHttpSpec` 用真实数据库与 `ApiRouter.httpApp`，时钟可控，不 sleep）

| # | 场景 | 期望 |
|---|---|---|
| R1 | Agent 桶：同一时刻连续 `take` 6 次 | 前 5 次放行，第 6 次 `RateLimited(1000)` |
| R2 | 接 R1，时钟 +999 ms / +1000 ms | 前者仍 429（`retryAfterMs` = 1），后者放行 1 次 |
| R3 | 人类桶：同一时刻 21 次；时钟 +200 ms | 前 20 次放行、第 21 次 429；+200 ms 后放行 1 次 |
| R4 | IP 桶：同一时刻 11 次；时钟 +6 s | 第 11 次 429 且 `retryAfterMs` = 6000；+6 s 后放行 1 次 |
| R5 | 键隔离 | 同一账号的人类桶与 Agent 桶互不影响；两个账号互不影响；两个 IP 互不影响 |
| R6 | 并发：同一 Agent 键 20 个并发 `take`（屏障同时释放） | 恰好 5 个放行、15 个 429 |
| R7 | 拒绝不消耗 | 连续 100 次被拒后时钟 +1 s，恰好放行 1 次 |
| R8 | `prune` | 补满的桶被删除、未补满的保留；删除后行为与删除前相同 |
| R9 | 硬上限：`maxKeys = 3`，第 4 个新键 | 先 `prune`；仍满时新键 429（`retryAfterMs` = 1000），已有键照常 |
| R10 | HTTP：Agent 凭证（闸门开）同一时刻 10 个 `GET identity/me` | 5 × 200、5 × 429，响应体 `{"kind":"RateLimited","retryAfterMs":…}`，状态码 429 |
| R11 | HTTP：闸门关闭的 Agent 同一时刻 10 次 `GET profile/directory` | 5 × 423、5 × 429；10 次都刷新了 `agentLastSeen`（被限流的请求也记 seen） |
| R12 | HTTP：Agent 凭证调用 H 端点（`identity/pairing-code`）6 次 | 5 × 403 `humanOnly`、第 6 次 429 |
| R13 | HTTP：无效 / 缺失凭证 30 次 | 全部 401，不产生任何桶（`size` 不变） |
| R14 | HTTP：同一对端 IP 11 次 `agent/pair`（错误配对码） | 10 × 404 `NotFound("pairingCode")`、第 11 次 429；换一个对端 IP（测试中构造不同 `remote`）照常 404 |
| R15 | HTTP：`register`、`login`、`agent/pair` 共用 IP 桶；缺 CSRF 头与畸形请求体也计数 | 各 4 次（其中 2 次缺 CSRF 头）后第 11 次（任一端点）429；缺 CSRF 的请求在桶未耗尽时仍是 403 `csrf` |
| R16 | HTTP：`world/info`、`agent/tools`、`/ws` 不限流 | 同一 IP 连续 50 次都不 429 |
| R17 | HTTP：`agent/observe` 挂起 | 一次挂起的 observe（`wait=25`，可控时钟推进）只消耗 1 个令牌：挂起期间同一 Agent 另发 4 次请求都放行，第 5 次 429 |
| R18 | 人类正常轮询不被误伤 | 模拟 027 / 028 的稳态轮询（每 5 秒 `relations` + `inbox`、每 3 秒 `circle/nearby` 与 `history`）与一次加载突发（`identity/me` + 15 张名片）持续 60 秒可控时钟：0 次 429 |
| R19 | 默认 `unlimited` | 未传 `limiter` 的 `Auth.live` / `httpApp` 行为与本工单之前相同（已有 Spec 全过即证明） |
| R20 | `ContractToolsSpec` | 按 §2.6 追加的断言通过；T1–T10 其余断言不变且全过 |

## 6. 禁止事项

- 不信任 `X-Forwarded-For` / `Forwarded` / `X-Real-IP`。
- 不把限流数值放进 `GameRules` 或任何契约类型；不新增 `CommandError` 分支。
- 不改任何路由的路径、输入输出、标签、描述；不改 `Csrf` 与 WS 帧限流。
- 不在 `Ref.modify` 的函数里做 I/O；不用 `sleep` 写测试。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 与 [D-023](../shared/decisions.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.infrastructure.* ahc.services.identity.* ahc.services.realtime.* ahc.services.agent.* ahc.ContractToolsSpec"` | 全部通过，覆盖 R1–R20 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` 两次；`sbt "testOnly ahc.ContractSchemaSpec ahc.ContractToolsSpec"` | 0；`openapi.json` 与 `ws-frames.schema.json` 与 036 的 T **逐字节相同**；`tools.json` 两次导出相同，相对 036 只有 `notice` 一处差异（贴出 diff） | 三方哈希、`tools.json` diff |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；生成物与 036 逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端（**不设** `AHC_RATE_UNAUTH_PER_MIN`，即生产默认值），原生 curl：① 注册 H 并配对 Agent（凭证 T），H 开一个世界页并切为 Agent 托管、T 调 `agent/gate` 开闸；② T 同时发 10 个 `GET identity/me` → 5 × 200、5 × 429（记录 `retryAfterMs`）；③ 等 `retryAfterMs` 后再 1 次 → 200；④ H 关闭世界页、宽限期满后 T 同时发 10 次 `GET profile/directory` → 5 × 423、5 × 429；⑤ 同一机器对 `agent/pair` 用错误码连续 11 次（1 分钟内） → 10 × 404、第 11 次 429 且 `retryAfterMs` ≈ 6000；⑥ H 的浏览器会话 60 秒内正常轮询（打开世界页、好友栏、聊天窗）→ 服务端 0 次 429 | 每步状态码、响应体、相对时间 | `rK-curl.txt`、服务端 429 计数 |
| A5b | 浏览器回归：设置 `AHC_RATE_UNAUTH_PER_MIN=1000`（runbook 记录理由：回归套件一分钟内注册超过 10 个账号），单 worker 运行 `e2e/m3-friends.spec.ts e2e/m3-circles.spec.ts e2e/m4-pairing.spec.ts`（若 040 已 DONE，加 `e2e/m4-delegation.spec.ts`） | 全部通过；服务端人类 / Agent 桶 0 次 429 | 测试输出、429 计数 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明；R6 / R10 的并发方式与结果。
- §2.2 接入点的代码位置，以及"429 先于 403 / 423、被限流仍记 seen"的测试证据（R11、R12）。
- 对端 IP 的取法与 `"unknown"` 键是否在 A5 中出现；M6 反向代理的注意事项（§2.3）。
- A3 的 `tools.json` diff 与 `openapi.json` 不变的证明。

## 9. 已裁定事项（D-030）

1. **人类突发 20**（平均 5 次/秒）：同意——世界页首屏会并发取多张名片。
2. **`AHC_RATE_UNAUTH_PER_MIN`（默认 10）**：同意。浏览器回归（一分钟内注册十几个账号）在 runbook 中设为 1000；**本工单 A5 与 043 的限流验收必须用默认值 10**，回执写明每次运行的取值。
3. **限流说明写进 `tools.json` 的顶层说明**（Agent 直接读清单），038 的 SKILL.md 同时说明：同意。
4. 本工单（以及 038 已列出的第八步）之后，`verify.ps1` 为八步；按 D-029 全部须为 0。
## 10. 澄清（v1.1，2026-12-01，D-034）

- A5b：只修私有验收启动器，在同一 T、新空库、每分钟 1000 下原样重跑四个文件（间隔按 D-033）。
- A6：同一 T、新空库、停止其他构建与浏览器后原样执行完整八步与 A7 一次；`EventBusSpec.E2` 的归类由 045 处理。
