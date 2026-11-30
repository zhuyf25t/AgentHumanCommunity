# 021 · 诊断并稳定两个回归用例：行走用例超时、在场用例的窗口遮挡

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M2（阻塞 020 的修复） |
| 层-模块 | qa-e2e |
| 依赖 | 020 r1 的失败证据（`collab/reports/020_r1.md` §2、§4，附件 `r1-a5-*`、`r1-presence-samples.txt`）；019 DONE |
| 版本 | v1（2026-11-30） |

## 1. 问题

1. **A7 在场用例**：P1 开始 10 秒时，观察者 B 的页面 `visibilityState` 变成 `hidden`（`m1-presence.spec.ts:148`）。去掉 `--disable-backgrounding-occluded-windows` 后，Chromium 会把**被其他窗口完全遮挡**的窗口视为隐藏；P1 开始时 A 的窗口被 `bringToFront()`，若两个有头窗口在桌面上重叠，B 就可能被遮挡。014 r2 通过、020 r1 失败，与窗口摆放位置有关。**这是测试环境的确定性问题，需要让两个窗口互不重叠。**
2. **A5 行走用例**：`m1-walk.spec.ts` 整例在第二次穿越前耗尽 120 秒（014 r2 中同命令 44.5 秒通过）。现有证据无法判断时间花在哪一段。**先诊断，再处理**：可能是测试等待条件的问题，也可能是产品问题（例如接管后的标签页、大地图或输入框状态异常）。

## 2. 已定规则

- **A7**：两个有头 Chromium 进程用 `--window-position` 与 `--window-size` 放在屏幕上**互不重叠**的位置（例如左右各半；屏幕不够大时允许缩小窗口，但视口仍为 1440×900 的设备尺寸可以改为能放下的尺寸，回执中写明实际值与屏幕分辨率）。P1 中 A 的"新标签页置前"只发生在 A 自己的窗口内，不得遮挡 B。测试开始时断言两窗口的屏幕矩形不相交（用 CDP `Browser.getWindowForTarget` 读取）。三个反节流参数仍须去掉。
- **A5**：给 `m1-walk.spec.ts` 每个阶段加带时间戳的日志（进入、东行、刷新、撞墙、第一次穿越、接管、接管后移动、第二次穿越、双人视野），并在失败时保存 Playwright trace。
  - 若诊断表明是**测试**的等待条件或步骤问题：在白名单内修正测试，不放宽任何业务断言阈值。
  - 若诊断表明是**产品**问题：不要修改产品代码，执行状态 `BLOCKED`，在回执中给出根因、复现步骤与 trace，由 Claude 开修复工单。
- 不提高整例超时来掩盖问题；若确需调整，必须给出各阶段实测耗时作为依据。

## 3. 允许修改的文件（白名单）

- `frontend/e2e/m1-presence.spec.ts`
- `frontend/e2e/m1-walk.spec.ts`
- `collab/shared/runbook.md`（补充有头测试的窗口布局要求）
- `collab/reports/021_rK.md`、`collab/reports/attachments/021/**`

不得修改任何产品代码、其他 e2e 文件、`playwright.config.ts`。

## 4. 冻结的定义

无。两个 spec 现有的业务断言（`nearby-count`、在场采样、行走格数 3–6、撞墙、穿越扣费、接管、双人像素）保持不变。

## 5. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | 诊断：在 T 之前的提交（即 020 的候选 `b175b5c`）上加阶段日志运行 `npx playwright test --workers=2 e2e/m0-world.spec.ts e2e/m1-map.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts e2e/m1-ws.spec.ts e2e/m1-walk.spec.ts` 直到复现或连续 3 次通过 | 给出各阶段耗时表；复现时给出 trace 与根因判断（测试 / 产品） | `rK-diagnosis.txt`、trace |
| A2 | 在 T 上运行 A1 的同一条命令，**连续 3 次** | 3 次都 16/16 | 测试输出；每次的阶段耗时表 |
| A3 | 在 T 上运行 `npx playwright test e2e/m1-presence.spec.ts`，**连续 2 次** | 2 次都 P1–P3 全部通过；窗口矩形不相交的断言通过 | 测试输出；窗口矩形与屏幕分辨率；采样序列 |
| A4 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` | 工作区干净 | `status` 输出 |

## 6. 回执要求

- 受测提交 T 与干净工作区证明。
- 明确写出 A5 超时的根因判断（测试 / 产品 / 未能复现）。若未能复现，写出 3 次以上运行的阶段耗时，说明 120 秒内的余量。
