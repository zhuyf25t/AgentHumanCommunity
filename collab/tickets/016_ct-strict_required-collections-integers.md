# 016 · 契约收紧：集合字段必填、整数严格

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1（为 007 及之后所有改契约的工单打底） |
| 层-模块 | ct-strict |
| 依赖 | 002（DONE：`contract/ws-frames.schema.json` 导出、`gen-ws.mjs`、帧样例）；000（DONE：OpenAPI 导出与 orval 生成） |
| 版本 | v1（2026-11-29） |

## 1. 目标

导出的两份契约（`contract/openapi.json`、`contract/ws-frames.schema.json`）与生成的前端类型、zod 校验器，和 Scala 的真实编解码行为一致：

1. **集合字段必填**：Scala 类型为 `List[...]` 或 `Map[...]`（且不在 `Option` 里）的字段，必须出现在所属对象的 `required` 中，生成的 TS 类型不带 `?`。circe 解码时缺失这些字段本来就会失败；tapir 默认把集合标为可选，导致契约比实现宽松。
2. **整数严格**：Scala 类型为 `Int` / `Long`（含 `opaque type` 底层为整数的，如 `Hp`、`MessageSeq`、`EncounterSeq`）的字段，生成的 zod 校验器拒绝小数。

## 2. 背景

- 评审 `collab/reviews/002_r2.md` §2：生成的校验器接受缺少 `avatars` 的 `Roster` 与 `worldPages = 1.5` 的 `GateChanged`，Scala 两者都拒绝；生成类型是 `avatars?: AvatarView[]`。
- 决策 D-010：只规定结果，不规定生成工具内部配置。实现方式由你选择（例如在共享编码约定中为集合提供 `isOptional = false` 的 tapir `Schema`；在生成后处理中为整数加 `.int()`），但必须满足 §5。
- 本工单**不改**任何领域类型的名字、字段或 JSON 形状；只改契约的严格程度。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/shared/JsonConventions.scala`（只追加编码 / 模式约定）
- `backend/src/main/scala/ahc/ContractExport.scala`（可把"构建两份契约 JSON"抽成可供测试调用的纯函数；输出文件与格式不变）
- `backend/src/test/scala/ahc/ContractSchemaSpec.scala`（新建）
- 其他 `backend/src/main/scala/**` 中**仅为让新约定生效而必须追加的 `import`**（每处在回执中列出；不得改其他内容）
- `contract/openapi.json`、`contract/ws-frames.schema.json`（重新导出）
- `contract/test-vectors/ws-frames.json`（`invalid` 追加 §5 的两条）
- `frontend/orval.config.ts`、`frontend/scripts/gen-ws.mjs`
- `frontend/src/generated/**`（重新生成）
- `frontend/src/infrastructure/contract.test.ts`、`frontend/src/infrastructure/wsFrames.test.ts`
- `collab/reports/016_rK.md`、`collab/reports/attachments/016/**`

不得修改 `package.json` / `package-lock.json`（不新增依赖）、`contract.ts`、任何页面代码、`test-vectors/message-chain.json`。

## 4. 冻结的定义

- 所有 `[FROZEN]` 领域类型不变；所有已有 JSON 样例（`message-chain.json`、`ws-frames.json` 的 `client` / `server` / `humanWithHp`）的期望结果不变。

## 5. 行为规格

| # | 要求 |
|---|---|
| S1 | `ContractSchemaSpec` 遍历两份导出契约中的每个对象模式：凡属性类型为 `array`，或为表示 `Map` 的对象（带 `additionalProperties`），都必须在该对象的 `required` 中。断言失败时列出 `模式名.属性名`。 |
| S2 | 同一 Spec：列出所有 `type: integer` 的属性（`模式名.属性名`），并断言其数量 > 0；该清单写进回执。 |
| S3 | `ws-frames.json` 的 `invalid` 追加两条：缺少 `avatars` 的 `Roster`；`worldPages` 为 `1.5` 的 `GateChanged`。`FramesSpec`（Scala）与 `wsFrames.test.ts`（zod）对**全部 6 条** `invalid` 都拒绝。 |
| S4 | `contract.test.ts` 追加：`WorldInfoSchema` 拒绝 `viewHalfWidth = 1.5` 的 `WorldInfo`；接受后端 `GameRules.default` 的真实 JSON。 |
| S5 | 类型层面：生成的 `Roster` 类型中 `avatars` 不可选（在测试里用类型断言证明，例如 `const r: Roster = { kind: "Roster" }` 必须是类型错误，用 `// @ts-expect-error` 锁定）。 |
| S6 | 已有的全部测试与样例期望不变并通过。 |

## 6. 禁止事项

- 不改领域类型、不改 JSON 形状、不新增依赖。
- 不手改 `contract/*.json` 与 `src/generated/**`（只能通过导出与生成）。
- 若某个集合字段在 Scala 中确实允许缺失（例如带默认值的解码器），不要为了通过 S1 而改它：在回执中列出并标 `BLOCKED`。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 0 | 末 10 行 |
| A2 | `sbt "runMain ahc.ContractExport ../contract"` | 0；两份文件更新 | 与 T 之前的版本相比的差异摘要：只允许 `required` 数组与整数格式相关的变化（逐条列出变化的模式名） |
| A3 | `sbt "testOnly ahc.ContractSchemaSpec ahc.services.realtime.objects.FramesSpec"` | 全部通过；S1 无违规；S2 清单 | 测试摘要与清单 |
| A4 | `cd frontend; npm ci; npm run gen:api` 连续两次 | 0；两次生成逐字节相同 | 哈希清单 |
| A5 | `npm run typecheck`；`npm test` | 0 错误；全部通过（含 S3–S5） | 输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1` | 0 | 汇总表 |
| A7 | A6 之后 `git --no-optional-locks status --porcelain` | 空（导出与生成与 T 中的版本一致） | 输出 |

## 8. 回执要求

- 回执头部写明受测提交 T 与干净工作区证明。
- 写明采用的实现方式（集合必填与整数严格各自怎么做到的）以及追加 `import` 的文件清单。
