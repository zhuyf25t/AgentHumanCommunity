# 031 · Agent 配对、吊销与"仅人类"守卫（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | be-identity |
| 依赖 | M3 已发布（`main` = `b5dc0ff`，`m3`）；007 ✔（`IdentityApi`、`IdentityTables`、`Auth`、`SessionSecret`、`IdentityTypes.{AgentToken, PairingCode}`、`actorFor` 的 Bearer 分支已按 `agent_links.token_hash` 解析为 `Actor(_, Agent)`）；001 ✔（V1 表 `agent_links`、`pairing_codes`）；[D-021](../shared/decisions.md)（"仅人类"端点统一返回 `Forbidden("humanOnly")`） |
| 契约 | ✱ 改 `contract/openapi.json` 与生成物；M4 契约链 031 → 032 → 037 → 034 → 036 → 042 的第一张 |
| 版本 | v1（2026-11-30） |

## 1. 目标

人类在浏览器里生成一次性配对码，交给自己的 Agent；Agent 用配对码换取 Agent 凭证（Bearer），之后以 `Actor.via = Agent` 调用 A 端点。人类可以随时吊销。新增一个"仅人类"守卫：Agent 凭证调用 H 端点一律 `Forbidden("humanOnly")`。不做限流（042）、不做闸门（032）。

## 2. 背景与已定规则

- README §8.1 端点表、§8.1 末段"Agent 凭证的权限范围只限于世界与社交：不能改邮箱 / 密码、不能吊销或生成配对码、不能注销账号"、§2.2（一个账号只有一个有效 Agent）、§12.1（接入流程）、§13（凭证只存哈希）。
- **数据**：沿用 V1，不加迁移。
  - `pairing_codes(code_hash bytea PK, account_id, expires_at)`：只存配对码的 SHA-256。
  - `agent_links(account_id PK, token_hash UNIQUE, paired_at)`：一个账号最多一行，即"只有一个有效 Agent"。没有过期列：Agent 凭证在被替换或吊销之前一直有效。
- **配对码**：8 个字符，取自 `PairingCode` 已有的字母表 `[A-Z2-9]`（34 个字符），用 `SecureRandom` 逐字符均匀抽取；有效期 **10 分钟**（`expires_at = now() + 10 min`，用数据库时钟，与 `human_sessions` 一致）；**一次性**。签发新码时，在同一事务中先删除该账号的全部旧码（未使用的与已过期的），因此每个账号任一时刻最多一个有效码。
- **配对**（`agent/pair`，无需登录）：在一个事务中 `DELETE FROM pairing_codes WHERE code_hash = ? AND expires_at > now() RETURNING account_id`——删除本身即"占用"，两个并发请求只有一个拿到行。拿到行 → 生成新 `AgentToken`（32 字节随机数，base64url 无填充，与 `SessionSecret.generate` 同法）→ `INSERT INTO agent_links … ON CONFLICT (account_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, paired_at = EXCLUDED.paired_at`——旧凭证的哈希被覆盖，旧凭证立即失效。没拿到行（不存在、已用、已过期）→ `NotFound("pairingCode")`，三种情况的响应**逐字节相同**（不泄露码是否存在过）。
- **吊销**（`agent/revoke`，H）：删除该账号的 `agent_links` 行；没有配对时同样返回 204（幂等）。旧凭证的下一次请求 → 401 `Unauthenticated`（`actorFor` 已有行为）。"立即踢出"在 M4 后续工单中扩展到挂起的 observe 与世界中的 Agent 角色（032 / 033 / 036），本工单只要求凭证失效。
- **"仅人类"守卫**：在 `object Auth` 中新增 `humanOnly(auth)`：先 `authenticate`，再要求 `actor.via == Human`，否则 `Forbidden("humanOnly")`。凭证缺失 / 无效仍为 `Unauthenticated`（先认证、后判种类）；Cookie 与 Bearer 同时出现仍为 `Invalid("credentials")`。H 端点一律用它作为 `serverSecurityLogic`；`AgentToken` 永远不能签发配对码、吊销或查询配对状态。
- **现有端点的 H / A 归属**（核对 README §8，本工单不改它们）：已实现的端点中，只有 `identity/logout` 是 H，而它只读会话 Cookie、不经 `Auth`，对 Bearer 天然无效，不需要守卫。其余已实现端点（`identity/me`、`profile/*`、`world/teleport`、`social/*`、`chat/*`）都是 H A。尚未实现的 H 端点 `world/delegation`（032）、`world/repel`（M5）届时使用本工单的守卫。
- **凭证与日志**：配对码与 Agent 凭证**只在响应体中出现一次**，不得写入日志、异常消息或 `toString`（请求 / 响应类型覆盖 `toString`，与 `RegisterRequest` 同法）；两个返回秘密的端点响应头带 `Cache-Control: no-store`。
- **CSRF**：三个 POST 都在 `/api` 下，照常要求 `X-AHC-CSRF: 1`（`Csrf` 中间件不变；`ahc.mjs` 在 038 中附带该头）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/identity/objects/Requests.scala`（追加 §4 的四个类型）
- `backend/src/main/scala/ahc/services/identity/objects/SessionSecret.scala`（追加 §4 的两个生成器与一个摘要重载；现有成员不变）
- `backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala`（`trait` 追加四个方法；`live` 的签名不变）
- `backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala`（追加查询）
- `backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala`（追加四个端点；`endpoints` 与 `serverEndpoints` 相应追加，`serverEndpoints` 的签名不变）
- `backend/src/main/scala/ahc/infrastructure/Auth.scala`（只在 `object Auth` 中追加 `humanOnly`）
- `backend/src/test/scala/ahc/services/identity/PairingSpec.scala`（新建）
- `contract/openapi.json`、`frontend/src/generated/**`
- `collab/reports/031_rK.md`、`collab/reports/attachments/031/**`

不得修改：`IdentityTypes.scala`、`Actor.scala`、`V1__init.sql`（不加迁移）、`Csrf.scala`、`ApiRouter.scala`（`IdentityRoutes` 已接入，无需改）、`Main.scala`、其他服务、前端源码（039 才做页面）、`IdentitySpec.scala` 已有用例。

## 4. 冻结的类型与签名

```scala
package ahc.services.identity.objects
final case class PairingCodeIssued(code: PairingCode, expiresAt: Timestamp) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "PairingCodeIssued(<redacted>)"
final case class PairRequest(code: PairingCode) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "PairRequest(<redacted>)"
final case class AgentCredential(token: AgentToken) derives Codec.AsObject, Schema: // [FROZEN]
  override def toString: String = "AgentCredential(<redacted>)"
final case class AgentLink(paired: Boolean, pairedAt: Option[Timestamp]) derives Codec.AsObject, Schema // [FROZEN]

object SessionSecret: // [FROZEN] 追加
  val generateAgentToken: IO[AgentToken]
  val generatePairingCode: IO[PairingCode]   // 8 个字符，[A-Z2-9] 均匀抽取
  @targetName("digestPairingCode") def digest(code: PairingCode): Array[Byte]

package ahc.services.identity.api
trait IdentityApi: // [FROZEN] 追加
  def issuePairingCode(actor: Actor): IO[PairingCodeIssued]                          // 调用方已保证 actor.via == Human
  def pair(request: PairRequest): IO[Either[CommandError, AgentCredential]]           // 失败只有 NotFound("pairingCode")
  def revokeAgent(actor: Actor): IO[Unit]
  def agentLink(actor: Actor): IO[AgentLink]

package ahc.infrastructure
object Auth: // 追加
  /** 认证后要求人类会话；Agent 凭证 → Forbidden("humanOnly")。 */
  def humanOnly(auth: Auth)(credentials: Credentials): IO[Either[CommandError, Actor]]
```

**端点**（`IdentityRoutes`，标签 `identity`，中文 summary 与 description；**都不带** `agent-tool`）：

| 端点 | 安全 | 输入 | 输出 | 调用者（README §8.1） |
|---|---|---|---|---|
| `POST identity/pairing-code` | `Auth.credentials` + `humanOnly` | – | `PairingCodeIssued`，`Cache-Control: no-store` | H |
| `POST identity/agent/pair` | 无 | `PairRequest` | `AgentCredential`，`Cache-Control: no-store` | — |
| `POST identity/agent/revoke` | `Auth.credentials` + `humanOnly` | – | 204 | H |
| `GET identity/agent` | `Auth.credentials` + `humanOnly` | – | `AgentLink` | H（README §8.1 已补，D-022） |

- `agent/pair` 的 description 写给 Agent 看："用人类在'我的 Agent'页面得到的 8 位配对码换取 Agent 凭证；凭证只返回这一次，请保存在本机，之后以 `Authorization: Bearer` 调用；需携带 `X-AHC-CSRF: 1`。"（它是 "—" 端点，按 README §8 规则不进 `tools.json`；`ahc.mjs` 的 `pair` 子命令直接调用它。）
- `PairRequest` 解码失败（长度 / 字符不符）→ 400 `Invalid`（沿用 `jsonPost` 的 400 变体）。

## 5. 行为规格（`PairingSpec` 用真实数据库，经 `ApiRouter.httpApp` 走 HTTP；需要"过期"时由测试直接把 `pairing_codes.expires_at` 改到过去）

| # | 场景 | 期望 |
|---|---|---|
| P1 | 人类 H 签发配对码 | 200，`code` 匹配 `^[A-Z2-9]{8}$`，`expiresAt` 在 `now + 10 min ± 5 s`；库中该账号恰有 1 行，`code_hash = SHA-256(code)`，库里**没有**明文；响应头 `Cache-Control: no-store` |
| P2 | H 连续签发两次 | 第一个码作废：用它配对 → 404 `NotFound("pairingCode")`；第二个码有效；库中该账号仍只 1 行 |
| P3 | 用有效码配对（无 Cookie、无 Bearer） | 200，`token` 为 43 字符 base64url；`agent_links` 有 1 行，`token_hash = SHA-256(token)`；用该 Bearer 调 `identity/me` → `{via: Agent}`，账号为 H 的账号；码已从库中删除 |
| P4 | 同一码再次配对；过期码；从未签发的码 | 三者都是 404 `NotFound("pairingCode")`，三个响应体与状态码**逐字节相同** |
| P5 | 并发：同一有效码 10 个并发 `agent/pair` | 恰好 1 个 200、9 个 404；`agent_links` 只 1 行，其哈希等于那唯一返回的凭证 |
| P6 | 重新配对：已配对后 H 再签发新码并配对 | 新凭证可用；**旧凭证 → 401**；`agent_links` 仍 1 行、`paired_at` 更新 |
| P7 | 吊销 | 204；旧凭证 → 401；`GET identity/agent` → `{paired: false, pairedAt: null}`；再吊销一次仍 204 |
| P8 | 配对状态 | 未配对 → `{paired: false}`；配对后 → `{paired: true, pairedAt}` 与库中 `paired_at` 一致 |
| P9 | "仅人类"守卫矩阵：对 `pairing-code`、`agent/revoke`、`GET identity/agent` 分别用 ① 无凭证 ② 无效 Cookie ③ 有效 Agent Bearer ④ Cookie + Bearer 同时 ⑤ 有效人类 Cookie | ①② 401 `Unauthenticated`；③ 403 `Forbidden("humanOnly")`，且**没有任何副作用**（不签发码、不删除 `agent_links`）；④ 400 `Invalid("credentials")`；⑤ 成功 |
| P10 | A 端点不受影响 | Agent Bearer 调 `identity/me`、`profile/directory` 照常 200（守卫只装在 H 端点） |
| P11 | CSRF | 三个 POST 不带 `X-AHC-CSRF: 1` → 403 `Forbidden("csrf")`，且不写库 |
| P12 | 秘密不外泄 | 运行 P1–P7 期间捕获的后端日志中不出现任何配对码或凭证明文（测试在 logback 上挂一个内存 appender 断言；或回执说明等价做法） |
| P13 | 账号删除级联 | 测试直接删除账号行 → `pairing_codes`、`agent_links` 随之删除（V1 的 `ON DELETE CASCADE`，回归断言） |

## 6. 禁止事项

- 不加迁移、不改 V1；不在任何表中存明文配对码或凭证。
- 不实现限流（042）、闸门 / `agentLastSeen`（032）、前端页面（039）。
- 不给 H 端点加 `agent-tool` 标签；不改已有端点的安全设置。
- 配对码比较只在数据库中按哈希进行，不在内存中逐字比较明文。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.identity.*"` | 全部通过，覆盖 P1–P13 与 `IdentitySpec` I1–I12 | 用例名 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"`；`sbt "testOnly ahc.ContractSchemaSpec"` | 新增 4 条操作（3 条受保护、`agent/pair` 无安全要求）；四条都**不**带 `agent-tool`；WS 契约与 M3 逐字节相同；Spec 通过 | 路径与标签列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次；`npm run typecheck`；`npm test` | 0；两次生成逐字节相同；全部通过 | 哈希清单、输出 |
| A5 | 空库启动真实后端，curl：注册 H（Cookie 1）→ `GET identity/agent`（未配对）→ `POST identity/pairing-code` → `POST identity/agent/pair`（无 Cookie）→ 用 Bearer 调 `identity/me`（via = Agent）→ 用 Bearer 调 `pairing-code`（403 humanOnly）→ 同码再配对（404）→ H 再签发并配对得到凭证 2 → 凭证 1 调 `identity/me`（401）→ H 吊销（204）→ 凭证 2 调 `identity/me`（401）→ `GET identity/agent`（未配对） | 每步状态码与响应体符合 §2、§5；附件中配对码与凭证打码（只保留前 2 个字符） | `rK-curl.txt` |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- P5 的并发方式（屏障、并发数）与结果；P12 的日志捕获方式。
- `humanOnly` 的接入位置，以及确认没有任何已有端点的安全行为发生变化（A2 中 `IdentitySpec` 与 A6 的全量通过）。

## 9. 已裁定事项（起草时的开放问题，见 D-022）

1. **`GET identity/agent`**：同意新增（H，输出 `AgentLink`）；README §8.1 端点表已补一行。
2. **错误分支**：未知 / 已用 / 过期的配对码统一为 404 `NotFound("pairingCode")`，三者逐字节相同、不可区分。
3. **暴力猜测窗口**：接受到 042 为止（M4 期间服务只在本机运行）；042 的按 IP 限流不提前，但 M4 发布前必须 DONE。