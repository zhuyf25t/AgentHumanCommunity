# 工单看板

> 唯一的工单状态源（collab/PROTOCOL.md §5）。Codex 只改自己工单的"状态"与"开始(UTC)"两列，且只能写 DOING / REVIEW / BLOCKED。
> 状态：TODO · DOING · REVIEW · DONE · REWORK · BLOCKED

> 并发规则见 `collab/CODEX_BOOT.md`「看板并发规则」：每行每个状态只有一个写入方；改动前先重读，只做局部替换。

**README 状态**：第一轮版本，第二轮更新进行中（冲突时以 `collab/shared/decisions.md`、工单与骨架代码为准）。

## 当前里程碑：M0 骨架

| # | 工单 | 依赖 | 状态 | 开始(UTC) | 白名单要点 |
|---|---|---|---|---|---|
| 003 | [大礼堂片区 OSM → 100×75 瓦片网格](tickets/003_map-osm_auditorium-tile-grid.md)（工单已修订 r2） | — | REVIEW | 2026-11-29T10:04:07Z | `assets/map/**`、`scripts/map/**`；评审见 `reviews/003_r1.md` |
| 001 | [本地 Postgres、Flyway、V1 迁移](tickets/001_db-infra_postgres-flyway-v1.md) | 000 ✔ | REVIEW | 2026-11-29T10:31:33Z | `deploy/`、`backend/build.sbt`、`AppConfig`、`Database`、`Main`、`V1__init.sql`、`MigrationSpec`、runbook |
| 002 | [WebSocket 帧契约导出与前端生成](tickets/002_ct-ws_frame-schema-and-codegen.md) | 000 ✔ | REVIEW | 2026-11-29T10:40:21Z | `ContractExport`、`FramesSpec`、`contract/ws-*`、`frontend/package*.json`、`src/generated/ws/**`、`contract.ts`、`wsFrames.test.ts` |

001 与 002 白名单不重叠，可以连续领取。002 若必须改 `backend/build.sbt`（属于 001），按其 §5.1 标 `BLOCKED`，等 001 `DONE` 后由 Claude 放行。

## 之后（M0 之后，尚未派发）

| 计划 | 内容 | 需要等待的具体依赖 |
|---|---|---|
| M1 起 | 账号与会话、名片、地图加载与渲染、WASD、大地图穿越、单窗口规则 | 需要 001（表）、002（帧）、003（地图）全部 `DONE`，以及 README 第二轮更新完成 |

## 已完成

| # | 工单 | 评审 | 本地提交 |
|---|---|---|---|
| 000 | [契约端到端打通 + 双向可见性校验](tickets/000_ct-pipeline_contract-end-to-end.md) | [r1 DONE](reviews/000_r1.md) | 提交信息以 `[000]` 开头（`git log --grep "\[000\]"`） |