# 000 · 契约端到端打通 + 双向可见性校验

<!-- 工单由 Claude 编写；Codex 不得修改本文件。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M0 |
| 层-模块 | ct-pipeline（契约管线，横跨后端、契约、前端） |
| 依赖 | 无 |
| 可见性口令 | `CLAUDE-000-Q7M4XK`（在回执第一行原样抄写） |

## 1. 目标

用两个真实端点证明"Scala 类型 → tapir 端点 → openapi.json → 前端生成的 TS 类型与 zod 校验 → 浏览器页面"整条契约管线是通的；同时证明 Claude 与 Codex 能看到对方刚写下的文件。

## 2. 背景

- 架构：README §4（技术选型）、§5、§6（文件架构）、§7（类型）、§11.3（契约同步）。
- Claude 已写好骨架：`backend/` 下全部 §7 类型、`GET /api/v1/world/info`、`GET /api/v1/identity/me` 两个端点与 `ContractExport`；`frontend/` 下工程配置、`httpClient.ts`、stores、世界页（含右上角小地图与大地图）。
- M0 没有数据库与会话存储：`Auth.m0` 对任何请求都返回 `Unauthenticated`，这是预期行为。
- 两个端点：
  - `GET /api/v1/world/info` → 200，`WorldInfo`（地图占位值 100×75、出生点 (50,37)，以及 `GameRules.default`）。
  - `GET /api/v1/identity/me` → 401，`{"kind":"Unauthenticated"}`。

## 3. 允许修改的文件（白名单）

新建：
- `backend/src/test/scala/ahc/shared/JsonConventionsSpec.scala`
- `backend/src/test/scala/ahc/services/world/objects/PresenceSpec.scala`
- `backend/src/test/scala/ahc/services/chat/objects/MessageChainSpec.scala`
- `contract/openapi.json`（由 ContractExport 生成，不得手改）
- `contract/test-vectors/message-chain.json`（见 §5.3）
- `frontend/orval.config.ts`
- `frontend/src/generated/**`（由 `npm run gen:api` 生成，不得手改）
- `frontend/src/infrastructure/contract.ts`（见 §5.4）
- `frontend/src/pages/world/WorldPage/functions/mapProjection.test.ts`
- `frontend/src/pages/world/WorldPage/functions/bigMapState.test.ts`
- `frontend/src/infrastructure/contract.test.ts`
- `frontend/playwright.config.ts`
- `frontend/e2e/m0-world.spec.ts`
- `frontend/package-lock.json`（由 npm 生成）
- `scripts/verify.ps1`
- `collab/reports/000_r1.md`、`collab/reports/attachments/000/*`

修改：
- `collab/shared/runbook.md`（填写工具链与命令）
- `collab/board.md`（只改 000 行的"状态"与"开始(UTC)"）
- `collab/heartbeat/codex.log`（追加）
- Claude 骨架文件（`backend/src/main/**`、`frontend/` 下已有文件）：**只允许** collab/PROTOCOL.md §8 所述的最小编译修复与依赖版本调整，每一处都在回执"偏离"一节列出。

## 4. 冻结的类型与签名

`backend/src/main/scala/**` 与 `frontend/src/**` 中所有带 `[FROZEN]` 标记的定义。尤其：
- JSON 约定：带参数的 enum 编码为 `{"kind": ...}`；无参数 enum 编码为字符串；`Option` 为 None 时省略字段（`ApiJson.jsonPrinter`）。
- `MessageChain.canonical` 的字段顺序与格式（README §3.1）。

## 5. 行为规格

### 5.1 后端测试（munit，`sbt test`）

`JsonConventionsSpec`——比较时把两侧 JSON 都用 `io.circe.Printer.noSpacesSortKeys` 打印后比较字符串（字段顺序不敏感）：

| 值 | 期望 JSON |
|---|---|
| `CommandError.Unauthenticated` | `{"kind":"Unauthenticated"}` |
| `CommandError.NotEnoughMp(Mp(15), Mp(3))` | `{"kind":"NotEnoughMp","required":15.0,"current":3.0}` |
| `CommandError.Paused(List(Blocker.NoWorldPage, Blocker.HumanControl))` | `{"kind":"Paused","blockers":["NoWorldPage","HumanControl"]}` |
| `Controller.Human` | `{"kind":"Human"}` |
| `Controller.Agent(Hp(80))` | `{"kind":"Agent","hp":80}` |
| `ActorKind.Agent` | `"Agent"` |
| `Timestamp.parse("2026-01-02T03:04:05Z")` | `"2026-01-02T03:04:05.000Z"` |
| `Timestamp.fromInstant(Instant.parse("2026-01-02T03:04:05.123456Z"))` | `"2026-01-02T03:04:05.123Z"` |

另外：
- 解码 `"AB"` 为 `Handle` 失败；解码 `"ab_1"` 成功。
- 解码 `" Hello​\u0007 "` 为 `MessageBody` 得到 `"Hello"`。
- 用 `ApiJson.jsonPrinter` 打印一个 `socialCooldownUntil = None` 的 `SelfStatus`：输出中不含 `socialCooldownUntil` 键，也不含 `null`。

`PresenceSpec`——`Presence.blockers`，规则取 `GameRules.default`（`agentTimeoutSec = 60`），`now = 2026-01-02T00:10:00.000Z`：

| # | delegation | worldPages | browserGraceUntil | agentLastSeen | 期望 |
|---|---|---|---|---|---|
| 1 | Agent | 1 | None | now − 5s | `[]` |
| 2 | Agent | 0 | now + 30s | now − 5s | `[]`（宽限期内） |
| 3 | Agent | 0 | now − 1s | now − 5s | `[NoWorldPage]` |
| 4 | Agent | 0 | None | now − 5s | `[NoWorldPage]` |
| 5 | Agent | 1 | None | None | `[AgentOffline]` |
| 6 | Agent | 1 | None | now − 60s | `[AgentOffline]` |
| 7 | Agent | 1 | None | now − 59s | `[]` |
| 8 | Human | 1 | None | now − 5s | `[HumanControl]` |
| 9 | Human | 0 | None | None | `[NoWorldPage, AgentOffline, HumanControl]` |

`MessageChainSpec`：
- 固定消息 m1：`conversation = 00000000-0000-0000-0000-000000000001`，`seq = 1`，`author = Player(00000000-0000-0000-0000-000000000002, Human)`，`body = "你好"`，`flags = []`，`sentAt = 2026-01-02T03:04:05.000Z`。`MessageChain.canonical(m1)` **逐字节等于**：
  `{"conversation":"00000000-0000-0000-0000-000000000001","seq":1,"author":{"kind":"Player","id":"00000000-0000-0000-0000-000000000002","via":"Human"},"body":"你好","flags":[],"sentAt":"2026-01-02T03:04:05.000Z"}`
- 构造 m1、m2（`Agent` 作者，正文 `"在的"`，带 `ContainsUrl` 标记）、m3（`System`，正文 `"某某加入了圈"`），依次用 `link` 计算哈希：
  - `verify((genesis, genesis), List(m1, m2, m3))` = `Intact(3, h3)`
  - 把 m2 的正文改成 `"不在"`（保持原 hash）：结论 `Broken(2)`
  - `verify((2, h2), List(m3))` = `Intact(3, h3)`
  - 跳号（m1, m3）：`Broken(3)`

### 5.2 契约导出

`cd backend; sbt "runMain ahc.ContractExport ../contract"` 生成 `contract/openapi.json`。若 tapir 默认输出的 OpenAPI 3.1 无法被前端生成器正确处理，改用 apispec 的 3.0.3 编码器输出（这属于 `ContractExport.scala` 的最小修改，须在回执中列出）。

### 5.3 哈希测试向量（跨实现交叉验证）

用 **Node 内置 `crypto`**（不是 Scala）独立计算 `sha256("0"×64 + "\n" + canonical(m1))` 的小写十六进制，并与 Scala `MessageChain.link(genesis, m1)` 的结果比较。两者必须相同。把结果写入 `contract/test-vectors/message-chain.json`：

```json
{ "description": "README §3.1 消息哈希链测试向量", "previous": "000…0（64 个 0）", "canonical": "<上面的规范字符串>", "hash": "<64 位十六进制>" }
```

### 5.4 前端契约入口 `frontend/src/infrastructure/contract.ts`

- 只做**重新导出**（re-export / 类型别名），不手写任何 schema 或类型。
- 必须导出类型：`Actor`、`CommandError`、`GameRules`、`MapMeta`、`Tile`、`WorldInfo`；必须导出 zod schema：`ActorSchema`、`CommandErrorSchema`、`WorldInfoSchema`，且 `z.infer<typeof XSchema>` 与类型 `X` 相同（在 `contract.test.ts` 中用编译期断言证明）。
- `CommandError` 必须是以 `kind` 为判别字段的联合类型（`error.kind === "Unauthenticated"` 能通过类型检查）。
- 生成工具首选 orval（collab/shared/decisions.md D-010）。若 orval 无法从 openapi.json 生成满足以上要求的 zod schema：**不要手写 schema**，标记 BLOCKED，在回执中附上生成结果与错误，并提出替代方案。

### 5.5 前端单元测试（vitest）

- `mapProjection.test.ts`：地图 100×75。`fractionToTile(0,0)` = (0,0)；`fractionToTile(1,1)` = (99,74)（夹边）；`fractionToTile(-0.5, 2)` = (0,74)；`parseTileInput` 接受 `"99","74"`，拒绝 `"100","0"`、`"-1","0"`、`"1.5","0"`、`"","0"`；`nextZoom` 不低于 1、不高于 6；`minimapHeightPx` 对 100×75 返回 138。
- `bigMapState.test.ts`：closed → toggle → open(zoom 1, selected null) → selectTile → zoom → toggle → closed；closed 状态下 selectTile 与 zoom 不改变状态。
- `contract.test.ts`：`CommandErrorSchema` 接受 `{"kind":"Unauthenticated"}` 与 `{"kind":"NotEnoughMp","required":15,"current":3}`，拒绝 `{"kind":"Nope"}`；`WorldInfoSchema` 接受真实后端返回的 JSON（把 A8 中 curl 得到的响应保存为测试夹具，放在 `contract.test.ts` 内联），拒绝删除了 `rules.mpMax` 的同一份 JSON。

### 5.6 E2E（Playwright，Chromium，视口 1440×900）

前置：后端 `sbt run` 与前端 `npm run dev` 同时运行。`e2e/m0-world.spec.ts` 打开 `http://localhost:5173/`，依次断言：

1. `[data-testid=world-status]` 包含 `地图 100×75 格`。
2. `[data-testid=session-label]` 文本为 `未登录`。
3. `[data-testid=mp-value]` 文本为 `100/100`。
4. `[data-testid=minimap]` 可见，且位于右上角：`box.x + box.width >= 1440 - 24` 且 `box.y <= 24`。
5. `[data-testid=minimap-coords]` 文本为 `(50, 37)`。
6. 截图 `r1-world-idle.png`（整页）。
7. 按空格 → `[data-testid=big-map]` 可见。
8. 在 `[data-testid=big-map-viewport]` 上滚轮向上一次 → 标题栏的缩放倍数大于 `1.00×`。
9. 点击 `[data-testid=big-map-surface]` 中心 → `[data-testid=selected-label]` 包含 `(`。
10. 在 `coord-x` 填 `10`、`coord-y` 填 `20`，点"定位" → `selected-label` 包含 `(10, 20)`；`[data-testid=teleport-confirm]` 为禁用。
11. 截图 `r1-bigmap-open.png`。
12. 按 Esc → `big-map` 不可见；点击小地图 → `big-map` 可见。
13. 在 `coord-x` 输入框中按空格 → 大地图**不**关闭（输入时不拦截空格）。

### 5.7 一键检查 `scripts/verify.ps1`

依次执行，任一步失败立即以非零退出码结束，最后打印每一步的耗时与结果：
1. `backend`：`sbt test`
2. `backend`：`sbt "runMain ahc.ContractExport ../contract"`
3. `frontend`：`npm run gen:api`
4. `frontend`：`npm run typecheck`
5. `frontend`：`npm test`
6. `frontend`：`npm run build`

（E2E 需要同时运行两个服务，不放进 verify。）

### 5.8 双向可见性校验

1. 回执第一行写本工单的可见性口令。
2. 新建 `collab/reports/attachments/000/r1-visibility.txt`，内容四行：
   - `codex-token: CODEX-000-<你自己生成的 6 位大写字母数字>`
   - `utc: <写入时间>`
   - `repo-root: <你看到的仓库根目录绝对路径>`
   - `ticket-sha256: <本工单文件的 SHA-256，小写十六进制>`
3. Claude 会在评审中原样写回你的 codex-token 并核对 SHA-256——这证明双方读写的是同一份字节。

## 6. 禁止事项

- 不手写 `frontend/src/generated/**` 与 `contract/openapi.json`。
- 不为让测试通过而修改测试期望值或冻结的定义；期望与实现不一致时，在回执中报告。
- 不新增依赖（除非是让生成工具工作所必需，且必须在回执中列出理由）。
- 不执行任何 Git 写操作。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 退出码 0 | 最后 10 行输出 |
| A2 | `cd backend; sbt test` | 退出码 0；三个 Spec 的全部用例通过 | 测试摘要（用例数、通过数） |
| A3 | `sbt "runMain ahc.ContractExport ../contract"` | 退出码 0；`openapi.json` 含两条路径、组件 `WorldInfo` `GameRules` `MapMeta` `Tile` `Actor` `CommandError`，两条操作都带标签 `agent-tool` | `openapi.json` 的 paths 与 components 键列表 |
| A4 | §5.3 交叉验证 | Node 与 Scala 的哈希相同 | 两侧输出；`message-chain.json` |
| A5 | `cd frontend; npm install; npm run gen:api` | 退出码 0 | 生成文件列表 |
| A6 | `npm run typecheck` | 0 错误 | 输出 |
| A7 | `npm test` | 全部通过 | 测试摘要 |
| A8 | `sbt run` 后 `curl -i http://127.0.0.1:8080/api/v1/world/info` 与 `/api/v1/identity/me`；再经 `http://localhost:5173` 代理各请求一次 | 200 + WorldInfo；401 + `{"kind":"Unauthenticated"}`；代理结果相同 | 四次响应的状态行与响应体 |
| A9 | `npm run build` | 退出码 0 | 输出摘要 |
| A10 | `npx playwright test e2e/m0-world.spec.ts` | §5.6 全部断言通过 | 测试输出；`r1-world-idle.png`、`r1-bigmap-open.png` |
| A11 | `powershell -File scripts/verify.ps1` | 退出码 0 | 最后的汇总表 |
| A12 | §5.8 | 文件存在、四行齐全 | `r1-visibility.txt` |
| A13 | 心跳（CODEX_BOOT.md §2） | `collab/heartbeat/codex.log` 中至少有一行 `trigger=scheduled` | 日志节选 + 定时任务的名称、触发时刻（东部时间 :00 / :30）、时区 `America/New_York` 与下一次触发时间 |

## 8. 回执要求

- 按 `collab/templates/report.md`。
- "环境"一节写全：操作系统、JDK、sbt、Scala（由 sbt 解析）、Node、npm、Playwright 与 Chromium 版本、实际解析到的各依赖版本（若有调整）。
- 把工具链与命令写进 `collab/shared/runbook.md`。
- 若本机缺少 JDK / sbt / Node 等工具：先在对话中告诉用户需要安装什么，得到同意后再安装，并在回执中写明。
