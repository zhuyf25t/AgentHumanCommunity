# 065 r2 · M45 世界页运行条件对照

| 条件 | 055 隔离复跑 | 061 r2 正式通过 | 065 r2 复验设置 |
| --- | --- | --- | --- |
| JVM | Windows Temurin 25.0.2，`ahc.Main` 编译类路径 | Windows Temurin 25.0.2+10，`ahc.Main` 编译类路径 | Windows Temurin 25.0.2+10，封存候选 JAR 的 `ahc.Main`，`AHC_LAN=false` |
| 启动参数 | `ActiveProcessorCount=4`、`Xms96m`、`Xmx640m`、UTF-8，无显式 GC | 相同 | 相同。相同参数的 JDK 预检选中默认 G1GC、1 个并发 GC 线程、4 个并发 Refinement 线程 |
| PostgreSQL | 外部 PG16 独立空库，历史集群 55431 | PG 16.13，55431，`template0` 新库，用户对象 0。集群配置 `max_connections=100`、`shared_buffers=128MB` | PG 16.13 专属回环集群 55469，逐套 `template0` 空库。同设定连接数、缓存，另留实际只读 `SHOW` 结果 |
| 数据库和帧节拍 | 产品 `Database.resource` Flyway 先启动迁移，Hikari 最大连接 10 | 同设置 | 同设置，world 移动 100 ms、Roster 100 ms、网关清理 1 s、快照 30 s、WS ping 20 s、连接超时 45 s、在场宽限 90 s、每连接出站队列 128 |
| 同源请求 | 回环 Vite 代理 `/api`、`/ws` | 同一 Vite 驱动，`watch=null`、HMR 关闭、API `changeOrigin=false`、`/ws` 启用 WS 转发 | 同一 Vite 驱动，从干净候选加载真实页面且核对代理与 JVM 的 `world/info` |
| 无头浏览器 | Chromium 159.0.8154.6、1 worker、0 重试，原世界页 config 采用默认后台节流启动参数 | Chromium 159.0.8154.6、1 worker、0 重试，删除 Playwright 三个默认反节流覆盖项 | 同 061 配置。原用例 10 个真实浏览器上下文，500×300，可信按键与实际 WebSocket |
| Trace 与日志 | 后端 stdout/stderr 写入本机 F 盘，隔离复跑后端日志无 `AHC_WALK_TRACE` 帧记录 | `AHC_WALK_TRACE=true`，服务端帧经 `IO.println` 写入本机 F 盘 stdout；历史原始后端日志 1,629,611 bytes | 同 trace 与重定向方式，F 盘为本地 NTFS。封存 JAR 的 SLF4J 根级别为 WARN，产品 trace 仍走 stdout |
| 隔离 | 按场次使用独立 Vite/JVM 和空库 | 一套服务，16 个主机快照未见其他 061 端口监听 | A1 与专项用例收尾后独占窗口，从新的 JVM、Vite、数据库与 Chromium 开始 |

062 以后对正常入口 `ahc.Main` 的装配增加 LAN 分支。在本轮 `AHC_LAN=false` 的路径，仍使用外部 PostgreSQL、磁盘地图和正常 Origin 校验。061 r2 到 065 r2 的 Gateway、World、Database 与 HttpServer 源文件一致。WsRoutes 的改动仅是额外的 LAN Origin 分支，正常分支仍要求浏览器 Origin 与 Vite 地址相同。候选 32712c3 与 1a412a3 的后端、契约和地图对象相同。

055 的第一次完整场次在 5.3–9.3 秒后停止收到 Status；隔离复跑的 2,376 次输入后来用最终配对规则离线取得 p95 59.687 ms。061 r2 是当前原始世界页用例直接 4/4、退出 0 的历史对照，2,397 次输入与 4,602 个服务端 Status，确认 p95 84.256 ms。065 r1 的 1,984 次输入中服务端收到 1,973 次，活动连接发出 52 个 Status。比较保留三轮自己的原始退出状态。

历史来源为 [055 r1](../../055_r1.md)、[055 r2](../../055_r2.md)、[061 r2](../../061_r2.md) 和 [064 评审](../../../reviews/064_r1.md)。
