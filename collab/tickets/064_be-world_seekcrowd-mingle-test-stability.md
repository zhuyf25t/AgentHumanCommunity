# 064 · 修复 055 的阻塞：SeekCrowd「在人群中走动」与验证套件的稳定性

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5（055 的阻塞修复） |
| 层-模块 | be-world + qa-infra |
| 依赖 | 055 r1（证据） |
| 版本 | **v1.1**（2026-12-02：§3.1 节奏改为「刷新之间连续走多段」；A2 门槛修订；A4 按 r1 的未复现统计视为通过——见 `reviews/064_r1.md`） |

## 1. 背景

055 r1 在候选 M = `596f6e3` 上发现三处阻塞。A10（合并提示）是前端问题，Claude 已在 `promptBurst` 修复。本工单处理另外两处，并定位一个未复现的异常：

- **A5**：`SeekCrowd` 在三人持续可见时静止 99.45%（门槛 ≤ 30%）。**这是工单 049 的规格缺陷**（「离最近的人 ≤ 3 格时原地停 3 秒再评估」），不是实现错误。规格改为下面的「在人群中走动」。
- **A1**：`verify.ps1` 三轮各有不同的偶发失败：C5 负载用例 5 秒超时；限流、社交用例超时；`MoveTo` 收到 WebSocket 1013；`PairingSpec.initializationError`（SLF4J `SubstituteLogger` 不能转换为 Logback `Logger`）；`AgentAvatarSpec.L3–L5` 的 `unexpected close 1013`。
- **A6 首轮**：十个页面持续发 `Walk`，5.3–9.3 秒后不再收到 `Status`；复跑未复现。

## 2. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/**`、`backend/src/test/scala/ahc/services/world/**`
- `backend/src/main/scala/ahc/services/realtime/**`、`backend/src/test/scala/ahc/services/realtime/**`（只为定位与修复 1013 / Status 停更）
- `backend/src/test/**`（测试的隔离、计时与日志初始化）、`backend/src/test/resources/**`、`backend/build.sbt`（只为测试的日志依赖与并行设置）
- `scripts/verify.ps1`、`scripts/load/**`、`frontend/e2e/**`
- `collab/reports/064_*`、`collab/reports/attachments/064/**`

## 3. 行为规格

### 3.1 SeekCrowd：在人群中走动（取代 049 §5.5 的「停 3 秒」）

| 状态 | 行为 |
|---|---|
| 看不见人 | 同 `Wander` |
| 看得见人，离最近的人 > 3 格 | 走向离人群 2–3 格的空格（不变） |
| **已在人群旁（≤ 3 格）** | （v1.1）人群中心每 **1.2–2.5 秒**重新计算；两次刷新之间**连续**走多段 1–3 步的短路径——一段到达后立即选下一段：离人群中心 1–4 格、离任何人 ≥ 1 格、不是当前格的可见空格；只有找不到合法目标时才原地等待。保持与人群的距离 ≤ 4 格 |
| 人群移动 | 每次选目标时重新计算人群中心 |

门槛（README §18.6）：三人持续可见时，Agent 的静止时间 ≤ 30%。走动的步子要短，不要撞进人群中间（终点不能有人，§18.8）。

### 3.2 验证套件稳定性

- **找到并消除**每个偶发失败的根因，不靠提高超时或重试来掩盖：
  - `PairingSpec` 的日志初始化竞态（SLF4J 在 Logback 就绪前被调用）；
  - WebSocket `1013`（服务器在什么条件下以 1013 关闭？是否是测试之间共享服务器或连接上限）；
  - C5 与限流、社交用例的超时（是否与其他套件并行运行、争用数据库连接）。
- 若根因是测试彼此并行，可以把相关套件串行化或给每个套件独立的服务实例与数据库。
- 产品代码只在确实发现缺陷时修改，回执写明。

### 3.3 A6 首轮 Status 停更

- 用 055 的 `frontend/e2e/m45-qa-world.spec.ts` 十人 WASD 用例**连续跑 10 次**，同时记录服务端每个连接的 `Walk` 接收、`Status` 发送与连接状态。
- 若能复现：找到原因并修复。若 10 次都不能复现：回执写明，并附 10 次的统计。

## 4. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` **连续 3 次**，每次新空库 | 3 次都退出 0 | 三份完整输出 |
| A2 | 055 的 A5 场景（三人缓慢移动、`SeekCrowd`、300 秒） | （v1.1）静止 ≤ 30%；Agent 自己 0 次 `Correction`；与最近的人的距离始终 ≤ 4 格；人类因目标格被 Agent 占用而收到的 `Correction` ≤ 3 次 | 分布与轨迹 |
| A3 | `SeekCrowd` 单测：靠近、在人群旁持续走动、人群移动时跟随、终点不与人重叠 | 通过 | 测试名 |
| A4 | §3.3 的 10 次十人 WASD | 每次 `Walk` → `Status` 全部配对；或给出复现与修复 | 统计 |

## 5. 回执要求

- 每个偶发失败写明根因、证据与修法。
- 完成后 Claude 会给出新的候选提交 M′，055 以 r2 只重跑 A1、A5、A10，其余项沿用 r1（产品代码在 M 与 M′ 之间的差异会列出）。
