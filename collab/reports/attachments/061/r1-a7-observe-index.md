# 061 A7 · M4.5 观测证据

受测产品为 `1033c10b5226202dfe3b6ae37adc2f2c16cb6b08`。三个正式场次均从干净检出运行，分别使用 PostgreSQL 16 新空库。复用 A6 的同提交后端编译产物，逐文件核对 2,035 个类和资源、67 项依赖及地图校验值。每组压缩包内保存产品 SHA、空库证明、运行前后 Git 状态和驱动来源。

## wait 响应大小（055 A2）

未压缩 UTF-8 响应实际为 **1,875 字节**，与 `Content-Length` 一致，低于 4 KB。响应含 5 人、2 个拟议圈、3 个有未读的会话，未读数为 2、1、1，并含 1 条实时发言。`raw/a2-wait.http-body.json` 保留原始响应实体，`raw/a2-summary.json` 记录 HTTP 元数据。[完整响应和复核日志](r1-a7-observe-wait-01.zip)

## 50 次 wait 唤醒（055 A3）

50 次均核对到从视野外进入的 `Approached` 事件。以服务器 `BodyNotice.Sight` 转发的事件时间为起点，以 Node 收齐响应实体最后一个字节为终点。最近秩 p50 **21.988 ms**、p95 **41.009 ms**、最大 **47.558 ms**，通过 p95 ≤300 ms 门槛。`raw/a3-samples.jsonl`、`raw/a3-distribution.csv` 和 `raw/a3-summary.json` 保存逐样本、分布和附带走格时间的指标。[50 个原始样本与独立复核](r1-a7-observe-wait-01.zip)

采集和独立复核均退出 0。停服时 `taskkill /T /F` 返回拒绝访问，启动器退出 1，`run.json` 保留当时状态。随后根据专属 JVM 的 PID、进程名和启动时间执行 `Stop-Process`，核实端口 18660 和 19660 均已释放，见 `shutdown-recovery.json`。[启动器原始结果和清理记录](r1-a7-observe-wait-01.zip)

## SeekCrowd 五分钟静止占比（055 A5）

观测窗为 2026-12-02 11:23:51.890–11:28:51.890 UTC。三位脚本人类始终可见，分别到达 137、136、136 格次，无纠正或未确认步行。记录到 18,011 个 Chromium 159.0.8154.6 绘制帧，最大帧间隔 19.60 ms。采集、离线分析和服务清理均退出 0。[轨迹一](r1-a7-observe-seekcrowd-01.zip) · [轨迹二](r1-a7-observe-seekcrowd-02.zip) · [轨迹三](r1-a7-observe-seekcrowd-03.zip)

正式验收沿用 055 r2 和 064 r2 的 `raw/a2-analysis.json` 口径。每个实际非零的 WorldCanvas 插值从其真实起点计入运动，到 250 ms、下一次插值起点或观测窗末尾三者中的最早时刻停止。累计移动 262.682 秒，静止 **37.318 秒（12.4394%）**，通过 ≤30% 门槛。超过 50 ms 的帧缺口为 0，保守静止上下界均为 12.4394%。`raw/a2-motion-intervals.json` 保存计算所用区间。[正式统计与逐帧数据](r1-a7-observe-seekcrowd-01.zip)

采集自检使用 `raw/a2-summary.json` 的逐帧口径。按相邻帧区间与当帧所见的 250 ms 插值的交集累计运动，得到移动 258.853 秒、静止 **41.147 秒（13.7157%）**，也低于 ≤30% 门槛。插值可能在相邻帧之间开始，逐帧估计和正式分析的区间边界会有差异。[采集摘要与原始绘制帧](r1-a7-observe-seekcrowd-01.zip) · [分卷二](r1-a7-observe-seekcrowd-02.zip) · [分卷三](r1-a7-observe-seekcrowd-03.zip)

首次启动已探活，Node 启动进程对象尚未返回可执行文件路径，启动器在采样前结束。两项服务按 PID、路径、启动时间和端口核对后关闭。正式场次在探活后重新读取进程路径，使用新空库采集完整窗口。[首次进程和清理记录](r1-a7-observe-seekcrowd-preflight-01.zip)

## 25 人请求合并（055 A10）

25 个独立账号在 **19.968 ms** 内发出请求，全部 HTTP 200。页面在 **887 ms** 内收到 20 条即时邀请，最多显示一张提示，合并后只有「20 个新请求」卡。点击「查看全部」后，页面和 API 均为 **待处理 20、排队 5、错过 0**。WebSocket、页面和 API 的 20 个发送者 ID 逐项一致。浏览器驱动和服务清理均退出 0。[合并提示原图](r1-a7-observe-inbox-prompt.png) · [收件箱原图](r1-a7-observe-inbox-20-plus-5.png) · [HTTP、WebSocket 和 DOM 原始数据](r1-a7-observe-inbox-01.zip)

## 驱动版本与分卷

| 检查 | 评审附件所在提交 | 本轮调整 |
| --- | --- | --- |
| 055 A2/A3 | `3118a51aef7b0cfa6f7e6f3d9f0262c5ecfdeca9` | 直接运行附件内脚本 |
| 055 r2 A5 / 064 r2 | `ffd966b2cccac94e56734ed493f9a84a59d21dad` | 直接运行附件内的采集和分析脚本 |
| 055 r2 A10 | `ff7eb4f21a9d1267b5dfa1c346d22fdcf8e190b8` | 候选路径和 SHA 由环境提供，断言沿用。适配后脚本 SHA-256 为 `27555851a5a5b4f63680eb7cb1951fb6f89c7d1c81f450ace1602fb64c71299a` |

每件 ZIP 和 PNG 均小于 1,000,000 字节。每组第一卷的 `manifest.json` 保存原始文件的长度、SHA-256 和所用 ZIP 条目。解压同一场次的全部分卷后，按 `entriesInOrder` 顺序拼接 `fragments/` 内对应条目即可还原被分割文件，归档时已逐文件回读核对。各组 ZIP 内附原版驱动及运行所用版本、后端编译来源和进程启停记录。
