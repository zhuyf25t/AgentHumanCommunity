# 本地运行手册

> 由 Codex 维护（Claude 只读）。记录在 Codex 机器（`F:\AgentHumanCommunity`）上把项目跑起来所需的一切：工具链版本、命令、端口、常见问题。
> 工单 000 会要求 Codex 首次填写本文件。

## 工具链

- Windows 10.0.19044，Temurin JDK 25.0.2+10，sbt 启动器 1.12.3。后端项目指定 sbt 1.10.7 和 Scala 3.3.4。
- Node.js 24.11.1，npm 11.6.2。前端依赖保存在 `frontend/node_modules`，项目的本机下载缓存放在 `.scratch/codex/`。
- 工单 000 实测使用 Playwright 1.65.1、Chromium Headless Shell 159.0.8154.6（revision 1255），浏览器目录为 `.scratch/codex/browsers`。orval 7.21.0、TypeScript 5.7.3、Vitest 2.1.9 和 Vite 6.4.6 的版本已记录在前端 lockfile 中。

## 命令

| 目录 | 命令 | 用途 |
|---|---|---|
| `backend` | `sbt compile`、`sbt test` | 编译、运行 munit 测试 |
| `backend` | `sbt "runMain ahc.ContractExport ../contract"` | 从真实端点导出 OpenAPI |
| `frontend` | `npm install`、`npm run gen:api` | 安装项目依赖、从契约生成前端代码 |
| `frontend` | `npm run typecheck`、`npm test`、`npm run build` | 类型检查、单元测试、生产构建 |
| 根目录 | `powershell -File scripts/verify.ps1` | 依次执行后端测试、导出、前端生成和检查 |
| `backend` 和 `frontend` | `sbt run` 和 `npm run dev` | 在两个终端分别启动后端与前端代理 |
| `frontend` | `npx playwright test e2e/m0-world.spec.ts` | 两个服务启动后执行 Chromium 端到端检查 |

## 端口

| 服务 | 端口 |
|---|---|
| 后端 | 8080 |
| 前端开发服务器 | 5173 |

## 常见问题

- 首轮依赖下载通过 Windows 当前配置的代理访问 Maven Central 与 npm 官方源。在本机 PowerShell 中可加载 `. ./.scratch/codex/build-env.ps1`，复用该次运行的 sbt 依赖缓存和 Playwright 浏览器路径。
- 后端有两个主类。在 `sbt run` 的入口选择中使用 `ahc.Main`，也可以显式执行 `sbt "runMain ahc.Main"`。运行一键检查前先退出同目录的服务端 sbt 会话，以释放启动锁。

## 数据库

从仓库根目录执行 `docker compose -f deploy/docker-compose.dev.yml up -d`，再以 `docker compose -f deploy/docker-compose.dev.yml ps` 检查 healthy。PostgreSQL 16 监听本机 5432，数据卷为 `ahc-pg-dev`。本地连接默认值在 `deploy/.env.example`。后端从进程环境读取 `AHC_DB_URL`、`AHC_DB_USER` 和 `AHC_DB_PASSWORD`。

本机验收经用户授权使用现有 PostgreSQL 16.13 程序创建了独立测试实例，数据目录为 `.scratch/codex/pg001/data`。该实例使用回环端口 55431，库名和用户均为 `ahc`。将 PostgreSQL 16 的 bin 加到当前终端 PATH 后，可以从根目录运行：

```powershell
pg_ctl -D .scratch/codex/pg001/data -l .scratch/codex/pg001/server.log -o "-p 55431 -h 127.0.0.1" -w start
$env:AHC_DB_URL = 'jdbc:postgresql://127.0.0.1:55431/ahc'
powershell -File scripts/verify.ps1
pg_ctl -D .scratch/codex/pg001/data -m fast -w stop
```

启动 `ahc.Main` 会对该库执行 Flyway 迁移，然后创建最多 10 个连接的 Hikari 池并启动 HTTP。迁移测试会删除并重建专用的 `ahc_test` schema，应在开发库上运行。

## 注册、登录与登出

本地同时启动后端和 Vite。在 PowerShell 7 执行以下命令，所有请求都经过 5173 代理。每次使用新的测试邮箱和 handle。部署在 HTTPS 时设置 `AHC_COOKIE_SECURE=true`。

```powershell
$base = 'http://localhost:5173/api/v1/identity'
$jar = (New-TemporaryFile).FullName
$email = Read-Host '测试邮箱'
$handle = Read-Host 'handle（3–20 位小写字母、数字或下划线）'
$pw = Read-Host '测试密码（8–128 位）' -MaskInput
$post = @('-sS', '-H', 'Content-Type: application/json', '-H', 'X-AHC-CSRF: 1')
try {
  @{ email=$email; password=$pw; handle=$handle } | ConvertTo-Json -Compress | curl.exe @post -c $jar --data-binary '@-' "$base/register"
  curl.exe -sS -b $jar "$base/me"
  curl.exe -sS -X POST -H 'X-AHC-CSRF: 1' -b $jar -c $jar -o NUL -w '%{http_code}\n' "$base/logout"
  @{ email=$email; password=$pw } | ConvertTo-Json -Compress | curl.exe @post -c $jar --data-binary '@-' "$base/login"
  curl.exe -sS -b $jar "$base/me"
  curl.exe -sS -X POST -H 'X-AHC-CSRF: 1' -b $jar -o NUL -w '%{http_code}\n' "$base/logout"
} finally {
  Remove-Item -LiteralPath $jar
  Remove-Variable pw
}
```

注册、登录和已登录的 `me` 返回当前账号及 `via=Human`。登出成功返回 204。缺少 `X-AHC-CSRF: 1` 的写请求返回 403。

## WebSocket 本地验收

在独立空库上启动后端，以 `ahc.Main` 为入口，将 `AHC_PUBLIC_ORIGIN` 设为 `http://localhost:5173`。本地 HTTP 环境使用 `AHC_COOKIE_SECURE=false`。在另一个终端从 `frontend` 运行 `npm run dev`，保持两个服务在线。

从 `frontend` 执行 `npx playwright test e2e/m1-ws.spec.ts`。测试通过真实注册获得会话，随后由 Chromium 在页面中打开同源 `/ws`，经 Vite 转发至 8080。浏览器自动携带 Cookie 并响应协议层 Ping。测试覆盖匿名连接失败、标签页接管、视野内其他角色、90 秒离线宽限和宽限内重连。请为宽限用例预留至少两分钟。

收集工单证据时，先创建本轮专用目录，将其绝对路径设为环境变量 `AHC_E2E_EVIDENCE_DIR`。保留 `r1-ws-frames.txt` 和测试输出，记录帧种类、发生顺序、观测时间与关闭码。验收完成后停止本次启动的两个服务。

## M1 有头浏览器在场验收

在可显示桌面窗口的 Windows 会话中运行。后端与 Vite 使用上节的同源配置。在候选提交的独立工作区完成 `npm ci`，从 `frontend` 执行以下命令。将 `PLAYWRIGHT_BROWSERS_PATH` 指向本机 Playwright 浏览器缓存，若只有 Headless Shell，可运行 `npx playwright install chromium --no-shell` 补齐配套的有头 Chromium。

```powershell
npx playwright test e2e/m1-presence.spec.ts
```

开始前让回归测试的标签页全部退出，并等待服务器 90 秒离线宽限及下一次扫描。A、B 各自使用临时浏览器配置。测试读取 Chromium 的实际参数，核对有头模式及三项后台反节流开关。它通过 `connectOverCDP` 的 `noDefaults: true` 连接原生窗口，保留浏览器自身的焦点与可见性。测试会切换标签页和窗口，请在测试期间让它管理这两个窗口。

A 在原生空白标签页读取屏幕工作区域和缩放比例。测试将两个窗口并排放在工作区域内，窄屏改为上下排列。开始采样前，用 CDP 的 `Browser.getWindowForTarget` 检查两个实际窗口都位于工作区域内且互不相交。屏幕分辨率、设备像素比、窗口坐标和实际视口尺寸记录在 `r1-presence-samples.txt`。P1 先在 A 窗口选中新标签页，再将 B 的观察页置前一次。确认 A 世界页隐藏且 B 观察页可见后开始六分钟计时。运行中请为这两个窗口保留可见的桌面区域，其他窗口也可能遮住观察页。

P1 在后台连续观察至少 6 分钟。P2 关闭最后一个世界页，观察至 105 秒。P3 在关闭后 30 秒重新打开，观察至 120 秒。将 `AHC_E2E_EVIDENCE_DIR` 设为本轮专用目录，用于接收 `r1-presence-samples.txt` 和三张截图，采样使用测试主机时钟。

## M2 十名玩家的负载验收

使用候选提交的独立干净工作区。按上文启动真实后端和 Vite，浏览器通过 `http://localhost:5173` 注册并连接同源 WebSocket。运行完整 020 时，后端验证使用测试库，浏览器阶段另从空库启动；M1 回归、M2 负载、有头在场依次复用同一组服务和数据库。相邻两组浏览器退出后各等 95 秒，让上一组账号的 90 秒离线宽限及后续扫描结束。

从 `frontend` 运行以下命令。若要将原始统计和截图保存在指定位置，先把 `AHC_E2E_EVIDENCE_DIR` 设为本轮独立证据目录的绝对路径。

```powershell
npx playwright test --workers=1 e2e/m2-load.spec.ts
```

测试建立十个独立的轻量浏览器上下文和一个打开世界页的观察者。收到初始状态后，每个机器人在 60 秒内每 100 毫秒沿可走路段移动 0.2 格。观察者在前台每 5 秒读取连接状态和附近人数。`r1-load-stats.txt` 包含逐账号收发数量、确认延迟 p50 / p95 / 最大值、逐步时刻、各次 Roster 的人数及身份掩码，以及观察者的采样值；对应画面见 `r1-load-observer.png`。

做里程碑验收时，另对监听 8080 的后端 JVM 约每 5 秒读取一次进程累计 CPU 时间。用相邻读数的 CPU 秒差除以实际经过的墙钟秒数，得到占用的逻辑核数。再除以主机逻辑核数即为整机 CPU 容量占比。
