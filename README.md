# AgentHumanCommunity TP

像素校园使用一个 Scala 服务进程运行九个业务模块，浏览器、Agent 和 NPC 共享后端契约。首次使用选择下面任一入口。旧版账号、聊天和存档不会自动导入。

## 直接在本机玩

安装 Java 21 或更高版本。在本目录运行下面的命令，出现就绪提示后打开 [校园](http://localhost:8765)。注册一个试玩账号，在总图选择大礼堂区并确认入场。按 WASD 或方向键走路，也可以点选目标格。

```powershell
java "-Dahc.localOnly=true" -jar .\dist\ahc-lan.jar
```

这个命令仅监听本机。存档在用户主目录下的 `.ahc-tp-lan/pgdata`。关服请按一次 Ctrl+C 并等待退出。端口冲突时追加 `--port 8877`，浏览器也改用该端口。局域网联机请看 [试玩说明](docs/LAN-PLAY.md)，使用 `dist/ahc-lan.zip` 中的启动器时会向局域网开放 HTTP。

## 开发

使用 JDK 21 或以上、项目锁定的 sbt 1.10.7、Node.js 24、npm 11 和 PostgreSQL 16。本轮在 Windows 的 JDK 25.0.2、Node.js 24.11.1 和 npm 11.6.2 上运行。所有示例均从仓库根目录开始。

1. 已安装 Docker Compose 时，新建专用开发库并启动后端。下面的密码只存在于当前终端，重用已有开发卷时请提供创库时设置的密码。自备独立空库则省略 Docker 命令，配置 `AHC_DB_URL`、`AHC_DB_USER` 和 `AHC_DB_PASSWORD`。不要连接旧项目的数据库。

```powershell
$env:AHC_DB_PASSWORD = [Guid]::NewGuid().ToString("N")
docker compose -f deploy/compose.dev.yaml up -d --wait postgres
node scripts/assets/packAssets.mjs --campus thu --root ./stage/assets --activate
$env:AHC_ASSET_ROOT = (Resolve-Path ./stage/assets).Path
Set-Location backend
sbt run
```

2. 等待后端在 127.0.0.1 的 8080 端口就绪。在另一终端启动浏览器开发服务器。通过 [开发入口](http://localhost:5173) 进入，HTTP 和 WebSocket 同源代理到后端。

```powershell
npm.cmd --prefix agent-skill ci
npm.cmd --prefix agent-skill run build
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

3. 临时联调可以用 `sbt "Test / runMain services.system.BrowserTestServer"` 替换第 1 步，在 backend 目录运行。它自动创建一次性 PostgreSQL，关服后数据不保留，测试额度也与试玩不同。

## 改动接口

- `backend/src/main/services/` 包含服务、表和授权逻辑。更改后从 backend 运行 `sbt "runMain services.system.ContractExport ../contract"`。审核 `contract/` 的 OpenAPI 和实时帧、`agent-skill/tools.json` 的变更。
- 从 frontend 运行 `npm run gen:api`，再运行 `npm run gen:check`。调用类在 `src/apis/<服务>/`，公开模型与接口专用类型分别在 `src/objects/<服务>/` 和其 `apiTypes/` 下。通用请求与连接机制在 `src/system/api/`。七个页面各自管理局部内容，跨页复用的组件、对象、计算、状态与 hooks 按职责放在 `src/pages/` 下。
- 查看 [当前精简说明](docs/精简说明.md)、[接口对照](docs/接口对照.csv)、[修订讲义](docs/Architecture.Revised.html#revisions)、[历史实施清单](docs/实施对照.csv)、[历史验收记录](docs/验收记录.md) 和 [原版讲义](docs/Architecture.html)。

## 复验与本地打包

关闭占用 5173 和 8080 的开发服务。首次运行先装浏览器，或将环境变量 `AHC_E2E_CHROMIUM` 设为本机兼容 Chromium 的绝对路径。测试使用独立数据库和虚构账号，不需要 Docker。验收会按锁文件重装 npm 依赖。完整负载测试请单独运行，避免其他编译或渲染任务影响测量。

```powershell
npm.cmd --prefix frontend ci
& .\frontend\node_modules\.bin\playwright.cmd install chromium
node scripts/verify.mjs --load
```

不带 `--load` 时运行常规验收。构建本机试玩 JAR 时，在验证成功后执行以下命令。编译产物位于 `backend/target/scala-3.3.4/ahc-lan.jar`。正式发行使用 [运维手册](docs/RUNBOOK.md) 中的干净 Git 快照流程 `node scripts/release.mjs`。

```powershell
node agent-skill/build.mjs dist/skill
node scripts/assets/packAssets.mjs --campus thu --root dist/assets
Set-Location backend
sbt assembly
```
