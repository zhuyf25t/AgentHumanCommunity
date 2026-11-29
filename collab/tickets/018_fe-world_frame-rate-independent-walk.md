# 018 · 行走速度与帧率无关；行走验收的截图步骤稳定化

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1（阻塞 014 的修复） |
| 层-模块 | fe-world |
| 依赖 | 013（DONE：`usePilotMovement`、`pilot.advance`、`e2e/m1-walk.spec.ts`）；014 r1 的证据（`collab/reports/014_r1.md` §3、附件 `r1-a6-walk-samples.txt`、`r1-a6-serial.txt`） |
| 版本 | v1（2026-11-29） |

## 1. 问题

1. **产品缺陷——行走速度随帧率下降**：`usePilotMovement.ts` 第 63 行把每帧推进时间截断为 100 ms。机器繁忙、帧间隔 300 ms 时，每帧丢掉 200 ms 的移动，按住 D 两秒只走了 2 格（应约 5 格）。玩家在卡顿时会觉得角色"变慢"，这与 README §2.4 的固定步速不符。
2. **测试稳定性**：`m1-walk.spec.ts` 双人场景对另一个页面整页截图时，在串行运行中 15 秒超时（该页面很可能处于后台，绘制被浏览器暂停）。

## 2. 已定规则

- **按真实经过的时间推进，分小步计算**：每帧取 `elapsed = now − previousTime`；若 `elapsed > 0.5 s`（标签页被挂起、长时间卡顿），只推进 0.5 s；否则推进全部 `elapsed`。推进时拆成每步不超过 0.1 s 的若干小步，逐步调用 `advance`（保证长帧也逐格检查墙，与 013 的 `advance` 语义一致）。
- 与服务器的约束一致：服务器额度上限为 1 秒的量（3 格），客户端单帧最多 0.5 s × 2.5 = 1.25 格，`Step` 至少间隔 100 ms 发出，不会因本修复触发 `TooFast`。
- `visibilitychange` 时停止移动的行为保持不变。
- **测试**：双人场景截图前，先对被截图的页面 `bringToFront()` 并等待一帧（`requestAnimationFrame`）；功能断言（`nearby-count`、`Roster`、像素颜色）不依赖截图是否成功之外的任何东西；截图超时视为失败，不要吞掉。

## 3. 允许修改的文件（白名单）

- `frontend/src/pages/world/WorldPage/functions/pilot.ts`、`pilot.test.ts`
- `frontend/src/pages/world/WorldPage/hooks/usePilotMovement.ts`
- `frontend/e2e/m1-walk.spec.ts`
- `collab/reports/018_rK.md`、`collab/reports/attachments/018/**`

不得修改其他文件（包括 `e2e/m1-presence.spec.ts`、任何后端文件）。

## 4. 冻结的签名

```ts
// pages/world/WorldPage/functions/pilot.ts 追加（advance 保持不变）
export const maxCatchUpSec = 0.5;
export const subStepSec = 0.1;
/** 推进 min(elapsedSec, maxCatchUpSec) 秒，拆成每步 ≤ subStepSec 的若干次 advance。elapsedSec ≤ 0 或非有限数时原样返回。 */
export function advanceFor(pos: Pos, heading: Heading, elapsedSec: number, rules: GameRules, walkable: (tile: Tile) => boolean): Pos;
```

`usePilotMovement` 改为调用 `advanceFor(pos, heading, (now − previousTime) / 1000, …)`。

## 5. 行为规格（单元测试）

| # | 输入 | 期望 |
|---|---|---|
| F1 | 无墙，向右，`elapsedSec = 0.3` | 走 0.75 格（与三次 0.1 s 的 `advance` 结果相同） |
| F2 | 无墙，向右，30 帧每帧 0.3 s（共 9 s，但每帧 ≤ 0.5 s） | 走 22.5 格——总位移与帧率无关：与 90 帧每帧 0.1 s 的结果相同（误差 < 1e-9） |
| F3 | `elapsedSec = 2.0` | 只走 `0.5 × 2.5 = 1.25` 格 |
| F4 | 一格宽的墙在 0.3 格外，`elapsedSec = 0.5` | 停在墙前（不穿墙） |
| F5 | `elapsedSec = 0`、负数、`NaN` | 原样返回（同一对象） |

## 6. 禁止事项

- 不改 `advance` 的签名与语义；不改服务器端规则；不新增依赖。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 F1–F5） | 用例名 |
| A3 | 空库启动真实后端与 `npm run dev`；**在制造负载的情况下**运行 `npx playwright test e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts`（默认 worker 数，即 014 A6 的原命令） | 16/16 通过；`m1-walk` 输出中 "D 2s" 一行的 HUD x 增量在 3–6 之间 | 测试输出 |
| A4 | 同一环境把 A3 的命令**连续再运行 2 次** | 两次都 16/16 | 测试输出 |
| A5 | 同一环境 `npx playwright test e2e/m1-walk.spec.ts --workers=1` | 通过（014 r1 中串行运行时截图超时的场景） | 测试输出；`rK-two-players.png` |
| A6 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` | 工作区干净 | `status` 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写出 A3、A4 三次运行中 "D 2s" 的动画帧数与 HUD x 增量，证明在低帧率下速度不再下降。
