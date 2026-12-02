# 065 r2 · 世界页十人 WASD 复验

候选 `1a412a3aae6dcdac850bcf0cac2d78a143601501`。原 `m45-qa-world.spec.ts` 的 A6 未达标，整套 3/4、Playwright 退出 1。A7 的 20 次点击全部到达，最慢 100.5 ms。两档 A8 展开、收起及滚轮检查通过。

## 浏览器输入与权威位置

10 个 500×300 Chromium 上下文均为真实人类 Pilot。每个按键记录可信、聚焦、前台可见，每名玩家使用四个方向且至少操作 60.089 秒。浏览器发出的 1,885 条 Walk 与 JVM 记录的 1,885 条可解码入站 Walk 逐条同序。全程保持连接，未报告出站队列溢出。

结束时 9/10 名角色的最后权威格与输入推演一致。第 3 名角色的驱动期望为 `(7,12)`，服务器最后一帧、浏览器的权威状态及 HUD 均为 `(7,11)`，客户端渲染中心为 `(7.5,11.5)`。三次 Correction 的前一方向与回滚格组合均指入不可行走地块，分别为从 `(5,19)` 向南两次和从 `(3,11)` 向北一次。按严格收发间隔核对，2 次可唯一归属于具体阻挡输入。

## 回包计时

| 原断言 | 实测 | 门槛 |
| --- | ---: | ---: |
| 首个 Status p95 | 242.569 ms | ≤150 ms |
| 确认帧 p95 | 308.050 ms | ≤150 ms |
| 未在下一次输入前匹配 Status | 23/1,885 | 0 |
| Correction | 3 | 0 |
| 权威终点一致 | 9/10 | 10/10 |

服务端活动连接追踪记录 2,718 条 Status，浏览器测量段记录 2,708 条，两侧计数包含的起始帧范围有差别。最长浏览器 Status 记录间隔 738.305 ms，未复现旧轮连续 5 秒以上的停止回包。离线以同一连接的朝向和格位对齐出站、入站时间，23 个原未配对中找到 15 个唯一迟到帧。另有 36 个原配对的 Status 早于对应 Walk 的 JVM 收包，其中 25 个有唯一替代。计入 2 个地形阻挡后仍有 17 个未确认。该离线分类保留原断言及退出码。

匹配到服务器追踪的诊断样本中，从 Chromium 记录发送到 JVM 解码收包 p95 为 29.110 ms，解码至关联 Status 出站追踪 p95 为 65.258 ms。两项各自统计独立的样本分布，且协议帧不带 Walk 请求编号。现有材料支持端到端延迟超标，尚不能定量拆分为浏览器收帧、代理、调度及网关各自的贡献。

## 环境与复现

候选源检出前后无修改。使用封存 JAR（SHA-256 `c4353435164006af52850ca9baf0caa48bcac90e214dfde7590a9a66257269ff`）的 `ahc.Main`，LAN 关闭。真实同源 Chromium 159.0.8154.6 请求经 Vite `18675/19675` 对接独立 PG16.13 空库的 55469，Playwright 单 worker、零重试。JVM 为 Temurin 25.0.2+10，保留默认 G1GC，成套服务期间未改 GC、连接池、tick、节流或产品规则。Vite 与 JVM 的 `world/info` 响应逐字相同。主机验收端口抽样只见本轮 JVM、Vite、PG 监听，原始日志无本轮网关周期任务或路径推进错误记录。主机采样记录监听与进程配置，未采集全机 CPU 使用率时序。启动设置及历史基线见 [运行条件对照](r2-a2-m45-startup-comparison.md)。

从工作区根目录以实际验收驱动执行，可在同一流程中复跑世界页和网格。

```powershell
pwsh -NoProfile -NonInteractive -File .scratch/codex/065-a2-m45/run.ps1 -Selection performance -CandidateSha 1a412a3aae6dcdac850bcf0cac2d78a143601501 -ProductRoot .scratch/codex/065-a2-m45/product-r2 -Jar .scratch/codex/062-package-1a412a3a/unpacked/ahc-lan/ahc-lan.jar -JarSha256 c4353435164006af52850ca9baf0caa48bcac90e214dfde7590a9a66257269ff -JarReference .scratch/codex/062-package-checkout
```

Playwright 原始结果、服务端 stdout/stderr、验收驱动、逐帧输入与离线对齐归档见 [M45 附件索引](r2-a2-m45-index.json)。
