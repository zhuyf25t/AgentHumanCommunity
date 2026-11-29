# 工单看板

> 由 Claude 独自维护（PROTOCOL §3、§6）。Codex 不改本文件；执行状态写在 Codex 自己的回执里，下表"执行"一列由 Claude 抄录，以回执为准。
> 看板状态：TODO（已派发）· DONE · REWORK · WITHDRAWN。回执执行状态：DOING · SUBMITTED · BLOCKED。

**项目状态**：▶ **进行中**（用户于 2026-11-29T14:45Z / 09:45 EST 按第三版协议 `71eb71c` 恢复）。暂停与恢复只由用户决定（PROTOCOL §14）。

**协作方式**：第三版协议——各自原生克隆，经 `origin/work` 协作；`main` 只接收已验收、已测试的里程碑提交（PROTOCOL §2、§12）。迁移快照：`b74cb4cf0a435c296997055ea3c3c378c2be4ec3`。

**README 状态**：**已更新到第二轮**（2026-11-29），并包含 M1 规则取舍（决策 D-013）。README 是架构的唯一真相源；若发现它与工单冲突，写进回执"疑问与提议"。

## M0 骨架

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 000 | [契约端到端打通](tickets/000_ct-pipeline_contract-end-to-end.md) | — | DONE（[r1](reviews/000_r1.md)） | — | 后端三个 Spec、`contract/openapi.json`、消息链测试向量、orval 生成物、`contract.ts`、vitest、Playwright、`scripts/verify.ps1` |
| 003 | [大礼堂片区 OSM → 100×75 瓦片网格](tickets/003_map-osm_auditorium-tile-grid.md) | — | DONE（[r1](reviews/003_r1.md) → [r2](reviews/003_r2.md)） | — | `assets/map/**`、`scripts/map/**` |
| 001 | [本地 Postgres、Flyway、V1 迁移](tickets/001_db-infra_postgres-flyway-v1.md) | 000：可编译的骨架与 `build.sbt` | TODO（重跑：交 r2，第三版回执） | r2 DOING（领取 `dfe0b68`） | `deploy/`、`backend/build.sbt`、`AppConfig`、`Database`、`Main`、`V1__init.sql`、`MigrationSpec`、runbook 数据库一节 |
| 002 | [WebSocket 帧契约导出与前端生成](tickets/002_ct-ws_frame-schema-and-codegen.md) | 000：OpenAPI 契约管线与 `contract.ts` | TODO（重跑：交 r2，第三版回执） | r1 已交（迁移前，无受测提交） | `ContractExport`、`FramesSpec`、`contract/ws-*`、`frontend/package*.json`、`frontend/scripts/gen-ws.mjs`、`src/generated/ws/**`、`contract.ts`、`wsFrames.test.ts` |
| 015 | [M0 里程碑验收](tickets/015_qa-m0_milestone-acceptance.md) | 001、002 DONE；**候选提交 M（见下，未填写前不可领取）** | TODO | — | 只写 `collab/reports/015_*` 与附件；在 M 的独立工作区中运行，不改任何已提交文件 |

**M0 候选提交 M**：（待定——Claude 在 001、002 `DONE` 后填写完整 SHA）

迁移说明：
- 000 与 003 在第二版协议下按共享目录中的文件验收；其内容分别在提交 `b3905e6` 与迁移快照 `b74cb4c` 中。
- 001、002 的 r1 回执是在共享目录上运行的，没有受测提交。**Codex 现在领取它们的 r2**：在本地克隆中、在 `origin/work` 上的一个提交 T 的干净工作区上重跑各自工单 §7 的全部验收，按第三版回执格式写明 T。实现文件若无需修改，T 可以就是领取时的 `origin/work` 提交；Claude 不对 r1 下结论，只评审 r2。两张工单白名单不重叠，可以连续领取。
- M0 发布（`main` + 标签 `m0`）要等 001、002 `DONE`，并在候选提交上通过 M0 验收（PROTOCOL §12）。

## M1 一个人的校园

**里程碑闸门**：
- M1 工单可以在 M0 发布之前领取和实现（白名单与 001、002 不重叠）。Codex 按编号领取，001、002 的 r2 先于 004 及之后的工单。
- M0 候选提交 M 由 Claude 在 001、002 `DONE` 后写在本看板上：取包含两者已验收版本的最早提交。若 M 不可避免地包含尚未 `DONE` 的 M1 实现，M0 发布推迟到那些工单 `DONE` 之后。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 004 | [后端读取地图：MapLoader → WalkGrid](tickets/004_be-world_map-loader-walk-grid.md) | 003：`m0-auditorium.tmj`；000：`MapMeta`、`Tile` | TODO | — | `world/objects/WalkGrid.scala`、`infrastructure/MapLoader.scala`、`WorldApi.scala`（追加 `live`）、`WalkGridSpec`、`MapLoaderSpec` |
| 005 | [移动与蓝条规则（纯函数）](tickets/005_be-world_movement-vitals-rules.md) | 000：`GameRules`、`Pos`、`Tile`、`Mp`、`Timestamp`、`CommandError` | TODO | — | `world/objects/Vitals.scala`、`world/objects/Movement.scala`、`VitalsSpec`、`MovementSpec` |
| 006 | [前端画出大礼堂地图：Pixi + 真实地形小地图 / 大地图 + 人类模式 HUD](tickets/006_fe-world_pixi-map-render.md) | 003：`.tmj` 与 7 色；000：`WorldInfo` / `MapMeta` 生成类型、`contract.ts`、世界页骨架、`e2e/m0-world.spec.ts` | TODO | — | `vite.config.ts`、`infrastructure/mapAsset.ts`、`infrastructure/pixi/**`、`WorldPage/functions/{tiledMap,terrainPixels,camera}*`、`WorldPage/hooks/useTerrainGrid.ts`、`WorldPage/components/{WorldViewport,MinimapCorner,BigMapOverlay,PlayerCardHud}.tsx`、`WorldPage/index.tsx`、`shared/theme.ts`、`styles.css`、`e2e/m1-map.spec.ts` |

004、005、006 三者白名单互不重叠，也不与 001、002、015 重叠。

### 提案（未派发）

以下仍是规划提案，不是工单；Claude 发布工单文件并在上表标为 TODO 之前，Codex 不得领取。

| 提案 | 内容 | 实际依赖（具体产物或接口） |
|---|---|---|
| 007 | be-identity：账号、会话、`Auth.live`、CSRF | 001 的 `Database.resource` 与 `accounts`、`human_sessions`；002 DONE（新端点会改 `contract/openapi.json`） |
| 008 | be-profile：名片与用户列表 | 001 的 `player_cards`；007 的 `Auth.live`（共用 `ApiRouter` / `Main`） |
| 009 | be-world：在线世界状态与穿越 | 004、005、007；001 的 `avatars` |
| 010 | be-realtime：WebSocket 网关与浏览器在场 | 002 的帧；007 的会话认证；009 的世界操作 |
| 011 | fe-identity：登录与注册页 | 007 的端点进入契约 |
| 012 | fe-profile：名片与用户列表页 | 008、011 |
| 013 | fe-world：WebSocket 客户端与行走 | 002、006、009、010、011 |
| 014 | qa-e2e：M1 验收 | 004–013 |

007 → 008 → 009 必须串行：三者都会改 `contract/openapi.json` 与前端生成物。

## 已完成

| # | 工单 | 评审 | 受测 / 所在提交 |
|---|---|---|---|
| 000 | [契约端到端打通 + 双向可见性校验](tickets/000_ct-pipeline_contract-end-to-end.md) | [r1 DONE](reviews/000_r1.md) | `b3905e6c189f0e1f25943f9e2c8745fb69e0b023`（第二版协议） |
| 003 | [大礼堂片区 OSM → 100×75 瓦片网格](tickets/003_map-osm_auditorium-tile-grid.md) | [r1 REWORK](reviews/003_r1.md) → [r2 DONE](reviews/003_r2.md) | `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`（第二版协议，迁移快照） |
