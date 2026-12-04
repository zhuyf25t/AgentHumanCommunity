# 065 r4 · 十人对照及原始帧复核

同批 A/B 的确认 p95 为 **169.505 / 82.998 ms（B − A = −86.507 ms）**。候选 B 的样本 p95 低于 150 ms，未触发评审所定的「B 比 A 高 50 ms 以上」的延迟回退判据。两场原套件仍退出 1。覆盖率、终点和补测结果见下表。[独立复算 JSON](rev4-m45-independent-audit.json)

| 场次 | 实测产品及路径 | 原始 Playwright 退出 | 最短按键窗 (ms) | Walk / 地形模型合法 / Status 确认 | 严格覆盖 | 未确认 | 一致终点 | 确认 p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | `edc87f0` · Vite | 1 | 60,162.1 | 2,247 / 2,247 / 1,240 | 55.18% | 1,007 | 1/10 | 169.505 |
| B | `7d35692` · Vite | 1 | 60,161.8 | 2,405 / 2,404 / 2,400 | 99.79% | 5 | 8/10 | 82.998 |
| C 首次 | `7d35692` · LAN 直连 | 未启动浏览器 | — | — | — | — | — | — |
| C 独立补测 | `7d35692` · LAN 直连 | 0 | 60,160.1 | 2,411 / 2,411 / 2,411 | 100% | 0 | 10/10 | 45.648 |

严格覆盖的分母为全部 Walk 减去已确认的地形拒绝。三场有样本的运行均无唯一配出的地形拒绝。因此 B 的 1 条未确认地形试步保留在 2,405 的分母。如果仅观察模型合法输入，B 是 2,400 / 2,404（99.83%）。A、B 的 p95 表示该场配得出的样本，尤其 A 有 44.82% 的输入未配到确认。

## 原帧顺序、Correction 和终点

- B 的 5 项未配包括 3 个被下一 Walk 截断的确认窗、1 个未确认地形拒绝，以及 1 个在 Status 之前遇到 Correction 的合法 Walk。三个被后续 Walk 截断的事件分别来自玩家 1 的原帧 258、玩家 4 的原帧 256、玩家 8 的原帧 231。
- 玩家 4 向北原帧 266 的推演目标是不可步行格 `(80,19)`。Chromium 先收到 `(80,21)` 的 Status，再发送向东帧 268，随后收到帧 269 的 `(80,20)` Correction。相同握手的 JVM 写入提交距前一条北向 Walk 281.535 ms、距东向 Walk 32.317 ms，Chromium 又在 9.899 ms 后收到。后一次向东出现 `(81,20)` 的 Status。协议缺少请求号，现有顺序无法唯一归属该 Correction。
- B 的两个终点差异分别是玩家 6 推演 `(31,27)`、实测 `(32,27)`，玩家 9 推演 `(38,52)`、实测 `(38,51)`。最后收到的 Status、JVM 对应帧和页面处理的格位一致。A 同样有下一 Walk 截断、测量末尾缺配、额外 Correction 及终点差异。C 补测没有这些异常。当前帧证据不足以把 B 的剩余断言失败归给前端。

[逐帧序号、时间差和格位](rev4-m45-frame-audit.json)

## 对齐及分段时钟

实际使用冻结驱动 `aa546a83663e5d678c18f5c418d609599a81e082`。同批 A/B 各有 10 个玩家，视口 500×300，Chromium 159.0.8154.6。运行器相邻的两场记录相隔 14.652 ms。A/B 共同使用同一依赖锁、Vite 配置、JVM 参数和 PostgreSQL 16.13 设置，每场各建新空库。运行副本只替换候选提交、候选 JAR SHA、前端入口路径及入口 SHA 四项。其他驱动文件均已核对冻结 SHA。独立复算沿用原 Walk/Status 匹配及最近秩 p95，未更改确认规则。

握手身份、连接内从 1 起的 Status 序号、格位和朝向在各采样边界逐帧对齐。CDP 由握手的单调时钟和墙钟锚恢复。A 的三个 Vite 观察器错误全部属于未发 Walk 的连接。A、B 和 C 独立补测的测量连接均无对齐错误。

| 分段 p95 (ms) | A · 2,143 Status | B · 4,307 Status | C 补测 · 4,653 Status |
| --- | ---: | ---: | ---: |
| JVM 写入提交 → 异步写完成 | 5.396 | 9.138 | 1.814 |
| JVM 写入提交 → Vite 写入 | 0.959 | 1.865 | — |
| Vite 写入 → Chromium 收帧 | 142.313 | 26.104 | — |
| JVM 写入提交 → Chromium 收帧 | 141.930 | 27.784 | 4.773 |
| Chromium 收帧 → 页面同步监听器返回 | 0.732 | 0.804 | 0.659 |

分段仅使用每个连接第一至最后一条 Walk 发出之间收到的 Status。各段独立取分位数。异步写完成的回调可能晚于下游收帧，数据保留对应负值。对已选 Status 再筛掉 JVM 提交早于发送或晚于 Chromium 接收的样本，A / B / C 补测分别保留 1,237 / 2,396 / 2,408 条。该子集的 Walk → 所选 JVM 提交 p95 为 51.510 / 63.045 / 28.311 ms，同一子集的 CDP 端到端 p95 为 169.156 / 82.998 / 45.648 ms。该时间关系无法排除周期性 Status。

## C 首次启动与独立补测

首次 `initdb.exe` 在创建内置 PostgreSQL 数据目录时失败，候选服务在 `/api/v1/world/info` 就绪前退出。首次没有 Playwright 数据，原联合文件保留缺少 raw 帧文件的覆盖错误。

独立补测使用相同候选、封存 JAR、JVM probe 和冻结驱动。运行根改用较短路径，控制副本只增加一行 C-only 调度替换。该次服务与 WebSocket 直连同一端口，使用独立内置 PostgreSQL 16。直接返回的 `/assets/index-DGYVJOTP.js` 与封存字节的 SHA-256 一致。就绪记录无 Vite PID，运行目录无 Vite 转发轨迹。结束后应用与内置 PostgreSQL 端口均释放。补测数据单列于 A/B 同批比较之外。

另行 B-only 复测的原结果退出 1，确认 p95 171.022 ms，8 项缺配、1 次未归属 Correction，终点 9/10。该场数据及复算保留在独立附件。[B-only 复测](rev4-m45-b-retry.md)

## 原始证据重放

分片索引记录 ZIP、分段及拼回原始文件的 SHA-256 和长度。环境 ZIP 包含冻结驱动、控制副本和独立 QA 源码。打开索引可定位 A、B、首次 C 和独立 C 复测的原始文件、日志及联合数据。[分片索引](rev4-m45-evidence-index.json) · [环境与工具](rev4-m45-environment-01.zip)

```powershell
py -3 <解出的路径>/analysis/qa-065v11-pack.py --prefix rev4-m45 --dest collab/reports/attachments/065 --restore .scratch/065-rev4-replay
py -3 <解出的路径>/analysis/qa-065v11-audit.py .scratch/065-rev4-replay --repo . --revision rev4 --allow-unmeasured-c --c-retry .scratch/065-rev4-replay/direct-retry
py -3 <解出的路径>/analysis/qa-065rev4-frames.py .scratch/065-rev4-replay --c-retry .scratch/065-rev4-replay/direct-retry --map .scratch/065-rev4-replay/source/assets/map/m0-auditorium.tmj --out .scratch/065-rev4-frame-replay.json
```
