# 002 · WebSocket 帧契约：JSON Schema 导出 + 前端类型与 zod 生成

<!-- 工单由 Claude 编写；Codex 不得修改本文件。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M0 |
| 层-模块 | ct-ws |
| 依赖 | 000（DONE：OpenAPI 契约管线已跑通） |
| 可见性口令 | `CLAUDE-002-K9F5QB`（在回执第一行原样抄写） |

## 1. 目标

WebSocket 帧（`ClientFrame`、`ServerFrame` 及其引用的全部类型）和 HTTP 一样有"后端定义 → 导出契约 → 前端生成类型与 zod 校验器"的机械保证。一组入库的帧样例同时被 Scala 解码、被前端 zod 校验，任何一侧漂移都会让测试失败。M0 不实现 WebSocket 连接本身。

## 2. 背景

- README §7.8（帧定义，第二轮：没有 Ping/Pong 帧，`Welcome(role, info, gate)`，新增 `GateChanged`）、§7.0 JSON 约定、§11.3 契约同步、决策 D-010（只规定结果，不规定工具内部配置）。
- 帧类型在 `backend/src/main/scala/ahc/services/realtime/objects/Frames.scala`，带 `[FROZEN]`，已有 circe 编码与 tapir `Schema`。
- 本工单与 001、003 没有文件重叠。**`backend/build.sbt` 不在白名单里**（它属于 001）——见 §5.1。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/ContractExport.scala`（追加导出 `ws-frames.schema.json`）
- `backend/src/test/scala/ahc/services/realtime/objects/FramesSpec.scala`（新建）
- `contract/ws-frames.schema.json`（生成物）
- `contract/test-vectors/ws-frames.json`（新建：帧样例，§5.3）
- `frontend/package.json`、`frontend/package-lock.json`（只为生成 ws 类型新增**至多 2 个** devDependencies，并扩展 `gen:api` 脚本）
- `frontend/scripts/gen-ws.mjs`（可选：若所选工具需要一个驱动脚本）
- `frontend/src/generated/ws/**`（生成物）
- `frontend/src/infrastructure/contract.ts`（只追加 §4.2 的再导出）
- `frontend/src/infrastructure/wsFrames.test.ts`（新建）
- `collab/reports/002_r1.md`、`collab/reports/attachments/002/**`
- `collab/board.md`（只改 002 一行）、`collab/heartbeat/codex.log`（追加）

## 4. 冻结的定义

### 4.1 契约文件

- `contract/ws-frames.schema.json`：JSON Schema 2020-12，一个文档，顶层 `$defs` 至少包含 `ClientFrame`、`ServerFrame`，以及它们引用到的每个命名类型（`TabRole`、`WorldInfo`、`AgentGate`、`AvatarView`、`Controller`、`SelfStatus`、`Event` …）。`ClientFrame` / `ServerFrame` / `Event` 等有字段的 enum 必须用 `oneOf` + 判别字段 `kind` 表达；无字段 enum（`TabRole`、`Blocker` …）是字符串 `enum`。
- 由 `sbt "runMain ahc.ContractExport ../contract"` 一次同时写出 `openapi.json` 与 `ws-frames.schema.json`；`openapi.json` 的内容不得因本工单变化（逐字节相同）。

### 4.2 前端出口（`src/infrastructure/contract.ts` 追加）

```ts
export type { ClientFrame, ServerFrame, TabRole, AgentGate, Blocker } from "<ws 生成物>";
export { ClientFrameSchema, ServerFrameSchema } from "<ws 生成物>";   // zod 校验器
```

页面与 hooks 将来只从 `@/infrastructure/contract` 取这些名字。

## 5. 行为规格

1. **后端导出**：用 tapir 自带的 Schema → JSON Schema 转换（`sttp.tapir.docs.apispec.schema.TapirSchemaToJsonSchema`）与 apispec 的 circe 编码器。若做到这一点必须修改 `backend/build.sbt`（例如 `jsonschema-circe` 不在类路径上）：**不要改**，把工单标为 `BLOCKED`，在回执里写明需要追加的依赖坐标与版本——Claude 会在 001 完成后放行。
2. **前端生成**：`npm run gen:api` 在生成 OpenAPI 产物之后，再从 `../contract/ws-frames.schema.json` 生成 `src/generated/ws/` 下的 TS 类型与 zod 校验器。工具由你选（D-010），要求：
   - TS 类型是以 `kind` 为判别字段的联合，`switch (frame.kind)` 能穷尽检查；
   - zod 校验器与 TS 类型一致：`z.infer<typeof ServerFrameSchema>` 与 `ServerFrame` 互相可赋值（在测试里用类型断言证明）；
   - 生成确定：连续两次生成逐字节相同。
3. **帧样例** `contract/test-vectors/ws-frames.json`：`{"client": [...], "server": [...], "invalid": [...], "humanWithHp": [...]}`。
   - `client`：`Step`、`TakeOver` 各 1 条；
   - `server`：8 种 `ServerFrame` 各至少 1 条，其中 `Welcome` 的 `info` 用 `WorldApi.m0Placeholder` 的真实编码，`gate` 至少 1 条含 3 个 blocker、1 条 blocker 为空；`Status` 中至少 1 条 `controller` 为 `{"kind":"Human"}`、1 条为 `{"kind":"Agent","hp":…}`；`Relay` 三种事件（World/Social/Chat）各 1 条，Chat 的消息带 `author.via`；
   - `invalid`：至少 4 条必须被两侧都拒绝的帧：`{"kind":"Ping"}`、`{"kind":"Pong"}`、`Welcome` 缺 `gate`、`Status` 中 `controller` 为 `{"kind":"Agent"}`（缺 `hp`）。
   - `humanWithHp`：恰好 1 条 `Status` 帧，其 `controller` 为 `{"kind":"Human","hp":50}`。期望：两侧都**解码成功**，但得到的值里**没有 HP**（多余字段被丢弃）；Scala 重新编码后 `controller` 正好是 `{"kind":"Human"}`。这证明"人类操控的角色在类型上没有 HP"：输入里塞进来的 HP 无处安放。
4. **`FramesSpec`**（munit）：读取样例文件；`client`/`server` 中每条：解码成功，且重新编码后与原 JSON **语义相等**（`io.circe.Json` 相等）；`invalid` 中每条：作为 `ClientFrame` 与 `ServerFrame` 都解码失败；`humanWithHp` 按上一条断言。
5. **`wsFrames.test.ts`**（vitest）：读取同一个样例文件；`client` 每条 `ClientFrameSchema.safeParse` 成功、`server` 每条 `ServerFrameSchema.safeParse` 成功、`invalid` 每条对两个 schema 都失败、`humanWithHp` 解析成功且结果的 `controller` 上没有 `hp` 键；外加一个类型层面的穷尽 `switch` 测试。两侧判定与本条不一致时在回执中报告，不要改冻结定义。

## 6. 禁止事项

- 不修改 `Frames.scala` 及其引用的任何 `[FROZEN]` 定义；两侧对 `invalid` 的判定不一致时报告，不要"修"。
- 不实现 WebSocket 服务端或客户端连接（M1/M2 的工单）。
- 不手改 `src/generated/**` 与 `contract/ws-frames.schema.json`。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 退出码 0 | 末 10 行 |
| A2 | `sbt "runMain ahc.ContractExport ../contract"` | 退出码 0；`ws-frames.schema.json` 存在；`openapi.json` 与 000 提交时逐字节相同 | `$defs` 键列表；`openapi.json` 前后的 SHA-256 |
| A3 | `sbt "testOnly ahc.services.realtime.objects.FramesSpec"` | 全部通过 | 测试摘要 |
| A4 | `cd frontend; npm install; npm run gen:api` 连续两次 | 退出码 0；`src/generated/ws/` 两次逐字节相同 | 文件列表 + 哈希 |
| A5 | `npm run typecheck` | 0 错误 | 输出 |
| A6 | `npm test` | 全部通过（000 的 15 项 + 本工单新增） | 测试摘要 |
| A7 | `powershell -File scripts/verify.ps1` | 退出码 0 | 汇总表（若 001 已合入且需要 Postgres，先启动它） |

## 8. 回执要求

- 第一行写可见性口令。
- 写明所选的生成工具、版本，以及为什么它满足 §5.2 的三条要求。
- 列出 `invalid` 每条在两侧的实际判定结果。
