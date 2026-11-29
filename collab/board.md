# 工单看板

> 由 Claude 独自维护（PROTOCOL §3、§6）。Codex 不改本文件；执行状态写在 Codex 自己的回执里，下表"执行"一列由 Claude 抄录，以回执为准。
> 看板状态：TODO（已派发）· DONE · REWORK · WITHDRAWN。回执执行状态：DOING · SUBMITTED · BLOCKED。

**项目状态**：▶ **进行中**（用户于 2026-11-29T14:45Z / 09:45 EST 按第三版协议 `71eb71c` 恢复）。暂停与恢复只由用户决定（PROTOCOL §14）。

**协作方式**：第三版协议——各自原生克隆，经 `origin/work` 协作；`main` 只接收已验收、已测试的里程碑提交（PROTOCOL §2、§12）。迁移快照：`b74cb4cf0a435c296997055ea3c3c378c2be4ec3`。

**README 状态**：**已更新到第二轮**（2026-11-29），并包含 M1 规则取舍（决策 D-013）。README 是架构的唯一真相源；若发现它与工单冲突，写进回执"疑问与提议"。

## M0 骨架

**M0 已发布**（2026-11-29T17:16Z）：`main` = `5fe6176df55b03a86b03e270820ac687852ff901`，附注标签 `m0`（对象 `dcab120`）。验收见 [015_r1](reviews/015_r1.md)。

**M0 候选提交 M = `5fe6176df55b03a86b03e270820ac687852ff901`**
（包含 000–003 的已验收版本与 001、002 的受测状态，不含任何 M1 实现；M1 的第一个实现提交 `13f502b` 在它之后。）

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 015 | [M0 里程碑验收](tickets/015_qa-m0_milestone-acceptance.md) | 001、002 DONE ✔；候选提交 M（上方）✔ | DONE（[r1](reviews/015_r1.md)） | — | 只写 `collab/reports/015_*` 与附件；在 M 的独立工作区中运行，不改任何已提交文件 |

**运行说明**：`verify.ps1` 第六步在 Codex 机器上偶发 `ERR_DLOPEN_FAILED`（Rollup 原生模块被占用，001 r2 与 015 r1 各一次）。此后各工单遇到时允许在同一 T 上原样复跑一次并附两次输出；复跑仍失败则 `BLOCKED`。

## M1 一个人的校园

**里程碑闸门**：
- M1 工单可以在 M0 发布之前领取和实现；M0 候选 M 已固定，之后的 M1 提交不影响 M0。
- 改 HTTP 契约的工单（016、007、008、009）必须串行：它们都会重新导出 `contract/*` 并重新生成 `frontend/src/generated/**`。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 016 | [契约收紧：集合字段必填、整数严格](tickets/016_ct-strict_required-collections-integers.md) | 002 ✔：WS 导出、`gen-ws.mjs`、帧样例；000 ✔：OpenAPI 导出与 orval | DONE（[r1](reviews/016_r1.md)） | — | `shared/JsonConventions.scala`、`ContractExport.scala`、`ContractSchemaSpec`（新）、必要的 `import`、`contract/*.json`、`ws-frames.json` 的 `invalid`、`orval.config.ts`、`gen-ws.mjs`、`src/generated/**`、`contract.test.ts`、`wsFrames.test.ts` |

| 009 | [在线世界状态、真实地图与穿越（后端）](tickets/009_be-world_live-state-teleport.md) | 004 ✔ `LoadedMap`；005 ✔ `Vitals` / `Movement`；007 ✔ `Auth` / `Actor`；008 ✔ `ApiRouter` 五参数；001 ✔ `avatars` | TODO（可领取） | — | `world/{objects/AvatarState,tables,api,routes}`、`Movement.scala`（仅标记）、`AppConfig`、`ApiRouter`、`Main`、`WorldSpec`、`MapLoaderSpec` / `IdentitySpec`（仅调用处）、`contract/openapi.json`、`src/generated/**`、`e2e/m0-world.spec.ts`（仅一行补丁） |
| 012 | [我的名片与用户列表页（前端）](tickets/012_fe-profile_card-directory-pages.md) | 008 ✔：profile 端点在契约与生成物中；011 ✔：登录态、`AppRouter`、HUD | TODO（可领取） | — | `AppRouter.tsx`、`pages/me/**`、`pages/people/**`、`pages/auth/**`（仅移动 `AuthForm`）、`contract.ts`、`PlayerCardHud.tsx`、`e2e/m1-profile.spec.ts` |

009 与 012 白名单不重叠（012 只读生成物、独占 `contract.ts`），可以并行。010（WebSocket 网关）依赖 009 的 `enter` / `leave` / `step`，在 009 DONE 后派发。

### 提案（未派发）

以下仍是规划提案，不是工单；Claude 发布工单文件并在上表标为 TODO 之前，Codex 不得领取。

| 提案 | 内容 | 实际依赖（具体产物或接口） |
|---|---|---|
| 010 | be-realtime：WebSocket 网关、`TabRole` 与接管、Step 校验、人类侧浏览器在场记账（协议层 Ping、90 秒宽限、`GateChanged`） | 002 ✔ 的帧；007 的会话认证；009 的世界操作 |
| 013 | fe-world：WebSocket 客户端与行走、接管、大地图穿越确认；把 `tiledMap` / `terrainPixels` / `camera` 移到 `shared/`（评审 006_r1） | 002 ✔、006 ✔、009、010、011 |
| 014 | qa-e2e：M1 验收（含三个真实浏览器在场场景，README §16） | 004–013、016 |
| 017 | ct-auth：OpenAPI 认证元数据——需要凭证的端点不再导出含空对象的 `security` 列表（评审 008_r1 §3.2）；M4 的 `tools.json` 依赖它 | 改契约与生成物，排在当前改契约的工单之后；不阻塞 M1 |

## 已完成

| # | 工单 | 评审 | 受测提交 T |
|---|---|---|---|
| 000 | [契约端到端打通 + 双向可见性校验](tickets/000_ct-pipeline_contract-end-to-end.md) | [r1 DONE](reviews/000_r1.md) | `b3905e6c189f0e1f25943f9e2c8745fb69e0b023`（第二版协议） |
| 003 | [大礼堂片区 OSM → 100×75 瓦片网格](tickets/003_map-osm_auditorium-tile-grid.md) | [r1 REWORK](reviews/003_r1.md) → [r2 DONE](reviews/003_r2.md) | `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`（第二版协议，迁移快照） |
| 001 | [本地 Postgres、Flyway、V1 迁移](tickets/001_db-infra_postgres-flyway-v1.md) | [r2 DONE](reviews/001_r2.md) | `dfe0b684c7072fba679219d4b657da28157a4cb4` |
| 002 | [WebSocket 帧契约导出与前端生成](tickets/002_ct-ws_frame-schema-and-codegen.md) | [r2 DONE](reviews/002_r2.md) | `5fe6176df55b03a86b03e270820ac687852ff901` |
| 004 | [后端读取地图：MapLoader → WalkGrid](tickets/004_be-world_map-loader-walk-grid.md) | [r1 DONE](reviews/004_r1.md) | `13f502b28761a19e826a6b7dc87693f900bb43e3` |
| 005 | [移动与蓝条规则（纯函数）](tickets/005_be-world_movement-vitals-rules.md) | [r1 DONE](reviews/005_r1.md) | `401c3b609e1b1c08e42d215193ed3e92d784a64c` |
| 006 | [前端画出大礼堂地图](tickets/006_fe-world_pixi-map-render.md) | [r1 DONE](reviews/006_r1.md) | `958c77ec5b7a86a71615a9fb1fbb6b1d99b77a13` |
| 015 | [M0 里程碑验收](tickets/015_qa-m0_milestone-acceptance.md) | [r1 DONE](reviews/015_r1.md) | M = `5fe6176df55b03a86b03e270820ac687852ff901`（已发布为 `main` / `m0`） |
| 016 | [契约收紧](tickets/016_ct-strict_required-collections-integers.md) | [r1 DONE](reviews/016_r1.md) | `6bb884b6f8d7c704b5914a4d6a5744beff9fe8ba` |
| 007 | [账号与会话](tickets/007_be-identity_accounts-sessions-auth.md) | [r1 DONE](reviews/007_r1.md) | `48ef22459fe150baf859043acb84359201db726f` |
| 008 | [名片与用户列表（后端）](tickets/008_be-profile_cards-directory.md) | [r1 DONE](reviews/008_r1.md) | `5862fff595bc9740b83a7be2f6f14b08c5f1eec8` |
| 011 | [登录与注册页](tickets/011_fe-identity_auth-pages.md) | [r1 DONE](reviews/011_r1.md) | `80921efc77bd763a42fd4d2832ba97ecc01ca432` |
