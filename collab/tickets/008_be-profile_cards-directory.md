# 008 · 名片与用户列表（后端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-profile |
| 依赖 | 007（DONE：`Auth.live`、`IdentityApi`、`ApiRouter.httpApp` 现签名、CSRF、解码失败统一为 `Invalid`）；001（DONE：表 `player_cards`、`accounts`）；016（DONE：严格契约）；000（DONE：`CardFace`、`PlayerCard`、`DirectoryPage`、`ProfileTypes`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

登录用户（人类或 Agent 凭证）可以读任何人的名片、分页浏览用户列表、修改自己的名片。还没写过名片的账号返回由 handle 派生的**默认名片**——注册时不写 `player_cards`。

## 2. 背景与已定规则

- README §7.3、§8.2、§3.3（名片是公开数据，所有已登录用户可见；邮箱永不出现）。
- **默认名片**：`displayName` = handle 的前 16 个字符（handle 只含 ASCII，最长 20），`sprite = Scholar`，`bio = ""`，`tags = []`。它只在读取时派生，不写库。
- **标签**：最多 `CardFace.maxTags`（8）个，不允许重复（大小写敏感比较）；违反 → `Invalid("tags", …)`。其余字段的校验由已冻结的 opaque 类型完成（解码失败统一为 `Invalid("body", …)`，见 007）。
- **用户列表**：按 handle 升序；每页固定 20 条；`after` 为上一页最后一个 handle（不含）；还有下一页时 `next` = 本页最后一个 handle，否则省略。包含所有账号（没有名片的用默认名片）。
- Agent 闸门（`Paused`）是 M4，本工单不做。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/profile/objects/CardRules.scala`（新建）
- `backend/src/main/scala/ahc/services/profile/tables/ProfileTables.scala`（新建）
- `backend/src/main/scala/ahc/services/profile/api/ProfileApi.scala`（新建）
- `backend/src/main/scala/ahc/services/profile/routes/ProfileRoutes.scala`（新建）
- `backend/src/main/scala/ahc/infrastructure/ApiRouter.scala`（追加 profile；新签名见 §4）
- `backend/src/main/scala/ahc/Main.scala`（装配）
- `backend/src/test/scala/ahc/services/profile/objects/CardRulesSpec.scala`（新建）
- `backend/src/test/scala/ahc/services/profile/ProfileSpec.scala`（新建：数据库 + HTTP 层）
- `contract/openapi.json`（重新导出）、`frontend/src/generated/**`（重新生成）
- `collab/reports/008_rK.md`、`collab/reports/attachments/008/**`

不得修改：`PlayerCard.scala`、`ProfileTypes.scala`、`identity/**`、`V1__init.sql`、`frontend/src/infrastructure/contract.ts`（属于 011）、任何前端页面。不新增依赖。

## 4. 冻结的类型与签名

```scala
package ahc.services.profile.objects
object CardRules: // [FROZEN] 纯函数
  def defaultFace(handle: Handle): CardFace
  /** 标签数量 ≤ maxTags 且无重复；否则 Left(Invalid("tags", 原因))。 */
  def validate(face: CardFace): Either[CommandError, CardFace]
  val pageSize: Int = 20
```

```scala
package ahc.services.profile.api
trait ProfileApi: // [FROZEN]
  /** 账号不存在 → NotFound("account")。 */
  def cardOf(id: AccountId): IO[Either[CommandError, PlayerCard]]
  /** 写当前 Actor 自己的名片（upsert，`updated_at = now()`），返回新名片。 */
  def putCard(actor: Actor, face: CardFace): IO[Either[CommandError, PlayerCard]]
  def directory(after: Option[Handle]): IO[DirectoryPage]
object ProfileApi:
  def live(xa: Transactor[IO]): ProfileApi // [FROZEN]

object ApiRouter:
  def httpApp(auth: Auth, identity: IdentityApi, profile: ProfileApi, world: WorldApi, cookieSecure: Boolean): HttpApp[IO] // [FROZEN]
```

**端点**（`ProfileRoutes`，前缀 `api/v1/profile`，全部 `securityIn(Auth.credentials)`、`errorOut(CommandError.output)`、标签 `profile` 与 `agent-tool`，带中文 `summary` 与写给 Agent 看的 `description`）：

| 端点 | 输入 | 输出 |
|---|---|---|
| `GET card/{accountId}` | 路径参数 `AccountId` | `PlayerCard` |
| `PUT card` | `jsonBody[CardFace]` | `PlayerCard` |
| `GET directory` | 查询参数 `after: Option[Handle]` | `DirectoryPage` |

## 5. 行为规格

| # | 场景 | 期望 |
|---|---|---|
| P1 | 未登录访问三个端点 | 401 `Unauthenticated` |
| P2 | 读一个没写过名片的账号 | 200，默认名片（handle `abcdefghijklmnopqrst` → displayName `abcdefghijklmnop`） |
| P3 | `PUT card` 合法 → 再 `GET` | 返回新内容；`player_cards` 一行，`updated_at` 已更新；再次 `PUT` 覆盖而不是新增 |
| P4 | `PUT card` 9 个标签 / 重复标签 | 400 `Invalid("tags", …)`，库不变 |
| P5 | `PUT card` 显示名 17 字 / 简介 141 字 / 未知 sprite | 400 `Invalid("body", …)` |
| P6 | `PUT card` 不带 `X-AHC-CSRF` | 403 `Forbidden("csrf")` |
| P7 | 读不存在的 accountId；路径参数不是 UUID | 404 `NotFound("account")`；400 `Invalid` |
| P8 | Agent 凭证（测试中插 `agent_links`）`PUT card` | 写的是该 Agent 所属账号的名片 |
| P9 | 25 个账号的用户列表 | 第 1 页 20 条、`next` = 第 20 个 handle；带 `after=next` 的第 2 页 5 条、无 `next`；整体按 handle 升序；响应中没有任何 `email` 字段 |
| P10 | `after` 不是合法 handle | 400 `Invalid` |

## 6. 禁止事项

- 不在注册流程中写名片；不改 identity 模块。
- 响应里不得出现邮箱。
- 不实现闸门、限流（M4 / M6）。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次（看板运行说明）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.profile.*"` | 全部通过，覆盖 P1–P10 | 用例名列表 |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` | 新增 3 条操作，均带 `agent-tool`；`ContractSchemaSpec` 通过 | 路径与标签列表 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次 | 0；逐字节相同 | 哈希清单 |
| A5 | `npm run typecheck`；`npm test` | 0；全部通过 | 输出 |
| A6 | 空库启动后经 5173 代理用 curl：注册 → 读自己的名片（默认）→ `PUT card` → 读回 → 用户列表 | 200 / 默认名片 / 200 / 新内容 / 含该账号且无邮箱 | `rK-curl.txt`（Cookie 打码） |
| A7 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A8 | A7 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明用户列表查询如何得到"是否还有下一页"（例如多取一条）。
