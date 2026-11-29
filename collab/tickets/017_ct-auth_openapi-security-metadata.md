# 017 · 契约认证元数据：需要凭证的端点不再声明"可匿名"

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1（为 M4 的 `tools.json` 打底） |
| 层-模块 | ct-auth |
| 依赖 | 016（DONE：`ContractExport` 的 `openApiDocument`、`ContractSchemaSpec`）；007 / 008 / 009（DONE：所有使用 `Auth.credentials` 的端点） |
| 版本 | v1（2026-11-29） |

## 1. 目标

导出的 `contract/openapi.json` 准确表达认证要求：使用 `Auth.credentials` 的操作要求"会话 Cookie **或** Bearer 凭证"二者之一，不再在 `security` 列表中包含表示"可匿名"的空对象 `{}`；公开端点（`world/info`、`identity/register`、`login`、`logout`）不声明 `security`。

## 2. 背景

- 评审 `collab/reviews/008_r1.md` §3.2：tapir 把 `Auth.credentials`（两个可选输入）导出为含 `{}` 的 `security` 列表。只读契约的客户端（M4 的 Agent 工具清单生成器、将来的 SDK）会因此认为可以匿名调用。
- `Auth.credentials` 已冻结，运行时行为（缺凭证 → 401，两者都有 → 400）不变；本工单只修正契约。实现方式由你选择（D-010），例如在 `ContractExport.openApiDocument` 中对文档做确定性的后处理，或用 tapir 的安全方案元数据；但不得修改 `Auth.scala` 的冻结定义与任何路由文件的端点形状。
- 期望的安全方案：`components.securitySchemes` 中恰有两个——`sessionCookie`（`type: apiKey`、`in: cookie`、`name: ahc_session`）与 `agentBearer`（`type: http`、`scheme: bearer`）；受保护操作的 `security` = `[{"sessionCookie": []}, {"agentBearer": []}]`（顺序固定）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/ContractExport.scala`
- `backend/src/test/scala/ahc/ContractSchemaSpec.scala`
- `contract/openapi.json`（重新导出）、`frontend/src/generated/**`（重新生成，若有变化）
- `collab/reports/017_rK.md`、`collab/reports/attachments/017/**`

与 010 不重叠（010 改 `realtime/**`、`WorldApi`、`HttpServer`、`ApiRouter`、`Main`、测试调用处、`e2e/m1-ws.spec.ts`）。不得修改路由、`Auth.scala`、`ApiRouter.scala`、`ws-frames.schema.json`。

## 4. 冻结的定义

无新类型。§2 的两个安全方案名与 `security` 形状即为冻结的契约约定，写入 `ContractSchemaSpec`。

## 5. 行为规格

| # | 断言（`ContractSchemaSpec` 新增） |
|---|---|
| S1 | 任何操作的 `security` 列表中都没有空对象 `{}` |
| S2 | `components.securitySchemes` 恰为 §2 的两个，字段如 §2 |
| S3 | 以下操作的 `security` 等于 `[{"sessionCookie": []}, {"agentBearer": []}]`：`GET identity/me`、`GET profile/card/{accountId}`、`PUT profile/card`、`GET profile/directory`、`POST world/teleport`；测试按"端点定义中是否含 `Auth.credentials`"自动推出这个集合，而不是手写列表（新增受保护端点时自动覆盖） |
| S4 | `GET world/info`、`POST identity/register`、`login`、`logout` 没有 `security` 字段 |
| S5 | 除 `security` / `securitySchemes` 外，导出前后 `openapi.json` 的其余内容结构相等 |

## 6. 禁止事项

- 不改运行时认证行为；不改任何端点的路径、输入、输出。
- 不手改 `contract/openapi.json` 与生成物。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。`verify.ps1` 第六步出现 `ERR_DLOPEN_FAILED` 时允许原样复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "runMain ahc.ContractExport ../contract"` | 0；变化只涉及 `security` 与 `securitySchemes`（列出变化的操作） | 差异摘要 |
| A3 | `sbt "testOnly ahc.ContractSchemaSpec"` | 全部通过，含 S1–S5 | 用例名 |
| A4 | `cd frontend; npm ci; npm run gen:api` 两次 | 0；逐字节相同；列出生成物是否有变化 | 哈希清单 |
| A5 | `npm run typecheck`；`npm test` | 0；全部通过 | 输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A7 | A6 后 `git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明；写明采用的实现方式。
- 若 T 中已含 010 的提交，写明。
