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

开始前让回归测试的标签页全部退出，并等待服务器 90 秒离线宽限及下一次扫描。玩家 A 使用有头完整 Chromium 的原生窗口，通过 CDP 连接时启用 `noDefaults: true`。观察者 B 使用完整 Chromium 的无头入口和独立账号，在自己的 WebSocket 上接收 Roster 并读取 HUD。两边都从 CDP 回读实际启动参数；A 的三个后台反节流开关应当缺席。

P1 在 A 的同一窗口内切到另一个标签页，记录世界页进入后台后的可见性、Welcome 计数和 B 看到的玩家。返回世界页时检查连接与 Welcome 计数。B 的采样可在后台执行，运行时不需要为测试窗口保留专属屏幕区域。

P1 在后台连续观察至少 6 分钟。P2 关闭最后一个世界页，观察至 105 秒。P3 在关闭后 30 秒重新打开，观察至 120 秒。将 `AHC_E2E_EVIDENCE_DIR` 设为本轮专用目录，用于接收 `r1-presence-samples.txt` 和三张截图，采样使用测试主机时钟。

## M2 十名玩家的负载验收

使用候选提交的独立干净工作区。按上文启动真实后端和 Vite，浏览器通过 `http://localhost:5173` 注册并连接同源 WebSocket。运行完整 020 时，后端验证使用测试库，浏览器阶段另从空库启动；M1 回归、M2 负载、有头在场依次复用同一组服务和数据库。相邻两组浏览器退出后各等 95 秒，让上一组账号的 90 秒离线宽限及后续扫描结束。

从 `frontend` 运行以下命令。若要将原始统计和截图保存在指定位置，先把 `AHC_E2E_EVIDENCE_DIR` 设为本轮独立证据目录的绝对路径。

```powershell
npx playwright test --workers=1 e2e/m2-load.spec.ts
```

测试建立十个独立的轻量浏览器上下文和一个打开世界页的观察者。收到初始状态后，每个机器人在 60 秒内每 100 毫秒沿可走路段移动 0.2 格。观察者在前台每 5 秒读取连接状态和附近人数。`r1-load-stats.txt` 包含逐账号收发数量、确认延迟 p50 / p95 / 最大值、逐步时刻、各次 Roster 的人数及身份掩码，以及观察者的采样值；对应画面见 `r1-load-observer.png`。

做里程碑验收时，另对监听 8080 的后端 JVM 约每 5 秒读取一次进程累计 CPU 时间。用相邻读数的 CPU 秒差除以实际经过的墙钟秒数，得到占用的逻辑核数。再除以主机逻辑核数即为整机 CPU 容量占比。

## M3 里程碑验收（029）

### 锁定候选与空库

在 `F:\AgentHumanCommunity` 的 `work` 分支推送候选后，记下其完整 40 位 SHA 为 T。正式命令都在 T 的独立检出中执行。例中的轮次为 r1；新一轮另取目录、库名和附件前缀。证据放在检出外的 `.scratch` 目录，最后由协调线程归档。验收编号和门槛见 [029 工单](../tickets/029_qa-m3_milestone-acceptance.md)。

```powershell
$repo = 'F:\AgentHumanCommunity'
$T = Read-Host '已推送的 029 候选完整 SHA'
if ($T -notmatch '^[0-9a-f]{40}$') { throw '需要完整提交 SHA' }
$tree = Join-Path $repo ".scratch\codex\029-r1-$($T.Substring(0,8))"
$ev = Join-Path $repo ".scratch\codex\029-r1-evidence-$($T.Substring(0,8))"
git -C $repo fetch origin
git -C $repo worktree add --detach $tree $T
if ($LASTEXITCODE -ne 0) { throw '独立检出失败' }
Set-Location -LiteralPath $tree
git --no-optional-locks rev-parse HEAD
git --no-optional-locks status --porcelain
git --no-optional-locks merge-base --is-ancestor HEAD origin/work
if ($LASTEXITCODE -ne 0) { throw '远端 work 尚不包含候选' }
foreach ($ancestor in @('origin/main','b3e26d0f6ca222df1bafa6aca220e3b4de31b871','6031fedde8f211d21621133fdc170f2021d41b5b',
  '2d2042dbeecbf230be164bcdeb510efd7872d46a','b094e958c3df79e95c2794fb4eca196a37cfa2b4','ed96fa73f986747aed4713347ff44aa4fac26eb1','b9572443b3126e5b2baf55c03c017e612e0fb0dd')) {
  git --no-optional-locks merge-base --is-ancestor $ancestor HEAD
  if ($LASTEXITCODE -ne 0) { throw "祖先检查失败 $ancestor" }
}
```

A1 记录 HEAD 与空状态，以上六个固定 SHA 依次取自 024 r2、025 r1、026 r2、027 r2、028 r1、030 r1 的通过评审。A3、A6、A7、A8、A9 各建一个 PostgreSQL 16 空库。可在之前授权的本机隔离实例上执行下例；`AHC_DB_USER` 与认证信息从本机环境取得。每组在启动进程之前设置该组环境，记录实际库名、OID、用户表数量。浏览器组切换前退出上一组的后端，由新进程加载下一库，Vite 可以继续代理同一候选。

```powershell
$group = 'A3'  # 后续依次改为 A6、A7、A8、A9
$dbName = 'ahc_029_r1_' + $group.ToLowerInvariant() + '_' + (Get-Date -Format 'yyyyMMddHHmmss')
$pg = @('-h','127.0.0.1','-p','55431','-U',$env:AHC_DB_USER)
createdb @pg --template=template0 $dbName
if ($LASTEXITCODE -ne 0) { throw '新库创建失败' }
psql @pg -d $dbName -v ON_ERROR_STOP=1 -c "SELECT current_database(), oid FROM pg_database WHERE datname=current_database()" -c "SELECT count(*) AS user_tables FROM pg_stat_user_tables"
$env:AHC_DB_URL = "jdbc:postgresql://127.0.0.1:55431/$dbName"
$env:AHC_PUBLIC_ORIGIN = 'http://localhost:5173'
$env:AHC_COOKIE_SECURE = 'false'
```

A2 从 `$tree\frontend` 执行 `npm.cmd ci`。A3 从检出根目录执行 `powershell.exe -NoProfile -File scripts/verify.ps1`，保存七步输出、退出码与各套件测试数。A4 检查 `git --no-optional-locks status --porcelain` 为空。A5 在根目录依次执行 `node --test scripts/map/` 与 `node scripts/map/check-map.mjs`，记录退出码和连通率。检查器会重写候选检出的 `collab/reports/attachments/003/r2-map-preview.png`。即使 SHA-256 与 T 中的图片相同，也先将本次输出复制到协调检出的 `collab/reports/attachments/029/r1-map-preview.png`，再从 T 恢复 003 的原路径。

### 浏览器组 A6–A9

先核对 `PLAYWRIGHT_BROWSERS_PATH` 中有锁文件所配的完整 Chromium。每组从 `$tree\backend` 执行 `sbt "runMain ahc.Main"`，另在 `$tree\frontend` 执行 `npm.cmd run dev -- --host localhost --port 5173 --strictPort`。就绪后通过 `http://localhost:5173/api/v1/world/info` 验证同源代理。第三个终端从 `$tree\frontend` 执行相应的 Playwright 命令。各组单 worker、零 retries，保存每个文件的用例数、耗时、退出码及浏览器版本和实际参数。

```powershell
# 每组开跑前执行，把 $group 改成当前编号。该目录也供无法自动建目录的旧 spec 使用。
$shots = Join-Path $ev $group
New-Item -ItemType Directory -Path $shots -Force | Out-Null
$env:AHC_E2E_EVIDENCE_DIR = $shots  # 适用于 A6、A8、A9 的既有 spec
$env:AHC_029_EVIDENCE_DIR = $shots  # A7 专项 spec
```

A6 的临时配置放在主克隆的 `.scratch` 中，令 `testDir` 指向候选的 `frontend/e2e`。沿用候选的同源 URL 与 1440×900 视口，使用 `channel: "chromium"`、`headless: true`，从默认参数中移除 `--disable-background-timer-throttling`、`--disable-backgrounding-occluded-windows`、`--disable-renderer-backgrounding`。一次 Playwright 调用按 `legacy → friends → circles` 的项目依赖顺序运行，三个项目分别匹配六个旧 spec、好友 spec、圈 spec。上一组页面关闭后留出 95 秒再启动下一组，覆盖世界服的 90 秒离线宽限及随后一次扫描；这一等待在用例之间，不改变用例自身的计时。回执附实际临时配置全文及实现等待的辅助文件全文。

```powershell
# A6：使用实际生成的绝对配置路径
$regressionConfig = Read-Host 'A6 三项目临时配置的绝对路径'
$specs = @('e2e/m0-world.spec.ts','e2e/m1-map.spec.ts','e2e/m1-auth.spec.ts','e2e/m1-profile.spec.ts',
  'e2e/m1-ws.spec.ts','e2e/m1-walk.spec.ts','e2e/m3-friends.spec.ts','e2e/m3-circles.spec.ts')
npx.cmd playwright test --workers=1 --retries=0 --config $regressionConfig @specs
```

| 组 | 本组原生命令（每行单独运行） | 取证 |
|---|---|---|
| A6 旧版回归 | 上述单次调用 | `r1-walk-metrics.txt` 中的 D 2s 行；好友 spec 的 `r1-social-steps.txt`、请求统计与可见性记录；圈 spec 的 `r1-circle-steps.tsv`、`r1-circle-status.tsv`。保留各 spec 截图。 |
| A7 三账号专项 | `npx.cmd playwright test --workers=1 --retries=0 e2e/m3-acceptance.spec.ts` | 新 spec 读取 `AHC_029_EVIDENCE_DIR`，没有轮次环境变量。原件为 `r1-proposed.png`、`r1-forming.png`、`r1-settled.png`、`r1-circle-chat.png`、`r1-friends.png`、`r1-out-of-circle.png` 及 `r1-m3-steps.txt`、`r1-mp.txt`、`r1-chain.json`。阶段计时以 B 接受到三方读到 Settled 为准。 |
| A8 十人负载 | `npx.cmd playwright test --workers=1 --retries=0 e2e/m2-load.spec.ts`；使用完整无头 Chromium 时传入本组的 `--config`，保留上述浏览器选项 | `r1-load-stats.txt`、`r1-load-observer.png`。同步对 8080 监听的后端 JVM 每约 5 秒采集 PID、时间戳、累计 CPU 秒，按 M2 一节计算负载窗口的整机占比。用 A8 本次实测 p50/p95/max、CPU 与 M2 历史数据对照。 |
| A9 在场 | 在专用桌面内执行 `npx.cmd playwright test --workers=1 --retries=0 e2e/m1-presence.spec.ts` | `r1-presence-samples.txt` 含 P1–P3 采样及 A/B 的 CDP 启动实参；三张原图为 `r1-p1-back.png`、`r1-p2-during.png`、`r1-p2-after.png`。 |

A9 使用专用 Windows 交互会话，或使用 022/023 已验证的 Win32 方式，在 `CreateDesktopW` 建立的私有桌面上以 `CreateProcessW` 的 `STARTUPINFO.lpDesktop` 启动测试进程。准备好后再开始唯一一次正式运行。记录桌面或会话名、A 的原生 Chromium 窗口归属，确保期间无人输入。现有 spec 自行启动 A 的有头窗口并通过 CDP 连接；观察者 B 使用另一完整无头 Chromium，两者互不遮挡。按样本中回读的参数核实 A 有头、B 无头，以及上述三个开关全部缺席。[独立桌面复验](../reports/022_r1.md) · [023 评审要求](../reviews/023_r1.md)

### 结果与复跑

- A6–A9 每组只有一次正式运行。任一浏览器组失败，保存原始输出、失败时画面及已取得的采样，按 029 记 BLOCKED，交 Claude 裁定。
- A3 仅在第 2 步 `sbt loadTest` 唯一失败原因是负载用例超时的情况下，可以在同一 T、新空库上原样复跑该步一次，成功后按 `verify.ps1` 原顺序完成第 3–7 步。最后一步 `npm run build` 遇 `ERR_DLOPEN_FAILED` 时可原样复跑一次。保留首跑和复跑的原始退出码与输出。[030 评审 §3](../reviews/030_r1.md) · [028 的分步证据](../reports/028_r1.md)
- A10 逐张查看 A7 原图，按 E1–E7 记录虚线绿圈、实线与倒计时、黄圈及开放状态、左右栏、标签颜色、小地图成员标记。M3 对照表另引 027 U7 的 Agent 颜色和 024 的 Agent 凭证写入用例。
- A11 核对三张历史图片的归档与恢复。A5 的地图预览归档为 `029/r1-map-preview.png`。A6 的 M0 spec 写入 `collab/reports/attachments/000/r1-world-idle.png` 和 `r1-bigmap-open.png`，将这两张新图先复制至协调检出的 `collab/reports/attachments/029/`，命名为 `r1-regression-world-idle.png` 和 `r1-regression-bigmap-open.png`，再从 T 恢复 000 的两条原路径。对照三张归档图的 SHA-256，核实 003 与 000 的三个原路径均已恢复为 T 中的 Git 对象，并以 `git --no-optional-locks status --porcelain` 确认受测检出为空。回执逐组注明数据库、桌面、浏览器、命令、计数和实际证据。


### M4 浏览器回归的注册限流

好友、圈和配对回归会在一分钟内注册超过 10 个测试账号。在启动回归专用后端的 PowerShell 窗口设置 `$env:AHC_RATE_UNAUTH_PER_MIN = '1000'`。该值只调整注册、登录和配对共用的 IP 桶补充速率。该桶容量仍为 10，人类与 Agent 的桶均沿用默认配置。按 D-033 共用后端与数据库时，各个独立浏览器 spec 之间等待实际 `presenceGraceSec + 5` 秒，当前为 95 秒。

042 A5 与 043 的限流验收使用默认的每分钟 10 次。启动相应后端前运行 `Remove-Item Env:AHC_RATE_UNAUTH_PER_MIN -ErrorAction SilentlyContinue`。已经启动的后端需用所选配置重新启动。

## M4 里程碑验收（043，用户操作独立桌面聊天）

从 `origin/work` 上已推送的候选提交 T 建立独立的干净检出。每个服务组使用从 `template0` 新建的 PostgreSQL 16 空库，启动前记录数据库名、OID、用户关系数、HEAD 与 `git status --porcelain`。本机服务仅使用回环接口。常规组浏览器访问 `http://localhost:5173`，后端使用 `127.0.0.1:8080`。为真人 A5 另开专用空库与检出，玩家访问 `http://localhost:18443`，静态预览将游戏请求转发到 `127.0.0.1:18444`。每次换组前关闭上一组进程，保存原始结果。

| 组 | 限流和运行方式 |
|---|---|
| A1–A4 | 基线与祖先核对后，依次运行 `npm ci`、`powershell -NoProfile -File scripts/verify.ps1`。另行导出三份契约/清单，比较 Git blob、磁盘文件和真实 `GET /api/v1/agent/tools` 的响应字节。 |
| A5、A10 | 使用独立空库和默认限流。为 A5 构建单独的前端，`VITE_AHC_SKILL_URL` 取 `https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/work/agent-skill/SKILL.md`，开跑前将公开响应与 T 的 Git blob 逐字节比对。仅提供静态构建产物、真实 API 和 WebSocket。 |
| A6–A9 | 使用默认限流。S0 负责观察托管、在场和中断，各场景使用各自新建的测试角色。A6 使用 Win32 独立桌面上的有头完整 Chromium，核对窗体所属桌面、当前输入桌面、标签页状态与启动参数。 |
| A11 | 使用默认限流与独立空库。使用本组注册的测试角色和配对码，逐条记录 10 次 gate 和 11 次 pair 的状态码与限流响应。 |
| A12 | 启动本组服务前设 `AHC_RATE_UNAUTH_PER_MIN=1000`。十一个无头回归文件按工单顺序运行，另在独立桌面运行有头 `m1-presence`。同一服务上的相邻文件间隔至少 `presenceGraceSec + 5` 秒。 |
| A13 | 使用默认限流与独立空库。十名玩家的 60 秒行走测量，与三个独立脚本角色的长轮询和每五秒移动在同一时间窗取证，记录逐玩家延时、CPU、HTTP 计数。 |
| A14–A15 | 清除 `VITE_AHC_SKILL_URL` 后构建并检查默认链接和页面提示。将旧用例覆盖的已跟踪截图另存为本轮证据，按原路径从 T 恢复，最后记录干净的 Git 状态。 |

默认人类桶每秒补 5 个令牌、容量 40；Agent 桶每秒补 1 个、容量 5；未登录 IP 每分钟 10 次。使用默认参数的各组在启动服务前清除 `AHC_RATE_UNAUTH_PER_MIN`。完整 Chromium 启动时移除 `--disable-background-timer-throttling`、`--disable-backgrounding-occluded-windows` 和 `--disable-renderer-backgrounding`，通过 CDP 回读参数。所有 Playwright 场景均用一名 worker，零次重试。

### 真实 Codex 入场

按用户最新确认的方案 A，H1 注册并在「我的 Agent」页点击复制。H2、H3 各使用独立的浏览器上下文。H1 在配对后切换为托管并保持世界页打开，H2、H3 与 A 完成画圈与聊天。人类侧用例在候选检出的 `frontend` 目录运行：

```powershell
npx playwright test --workers=1 --retries=0 e2e/m4-acceptance.spec.ts --grep '@043-a5'
```

`AHC_043_EVIDENCE` 与 `AHC_043_BRIDGE` 分别指向两个已建的、互不嵌套的私有绝对目录。新会话在另一个空目录开始，使用自己的 `AHC_HOME`。用户在 Codex 桌面端为独立空目录新建聊天，先约定每次运行游戏 CLI 时将 AHC_HOME 指向该目录下的 .ahc。确认就绪后，用户在小窗口复制 H1 页面实际生成的提示，原样发送给新聊天；等该聊天开始问卷，再按本轮虚构玩家答案表作答。第 28 题选择暂停并交给人类，第 29 题保留轻量模型示例。用户在玩家聊天中授权其入场和在圈聊中打招呼；执行方通过 H1 的世界页提供只读画面。设置 `AHC_043_VIEW_DIR` 时观察窗读取该目录的 `world.jpg`。使用 `AHC_043_A10=1` 在同一次人类会话中继续 A10，完整核对聊天历史、独立会话的本地拒绝和日志。按 043 §9 保存初始输入、完整输出、`journal.md` 与服务端请求时间线的脱敏副本，配对码和凭证最多保留前两字符。配对失败、运行环境不满足或验收断言失败时，按原结果交回。

### 脚本化观察与负载

S0、S1–S3 使用 `scripts/load/agent-sim.mjs`。参数 `--base-url` 只接受本机游戏回环地址，`--evidence` 为本次新建的 JSONL 路径。子进程从 stdin 接收独立场景的 JSON 行，逐次写出状态与时间，凭证留在进程内存。S0 由下列 Playwright 用例自动启动和收尾；独立桌面启动器传入实际的 `AHC_043_DESKTOP` 和 `AHC_043_EVIDENCE`。

```powershell
npx playwright test --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g '043 S0'
node scripts/load/agent-sim.mjs --scenario m4-043-load --base-url http://localhost:5173 --evidence <本次全新的采样文件>
```

A13 在准备阶段为 S1–S3 分别注册、生成配对码、切换为 Agent，并保持各自世界页打开。用进程私有标准输入交付这三个测试码。记录各角色在场和闸门状态，再启动原 `e2e/m2-load.spec.ts`，保留其实际公共开始时刻，与 S1–S3 的 `observe(wait=25)`、五秒移动记录及进程 CPU 样本对齐。默认链接截图另用 `--grep '@043-a14'`。
