# 062 · 局域网试玩包：一条命令开服，朋友打开地址就能一起玩

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | **M5.1**（D-064） |
| 层-模块 | ops-lan + be-infrastructure + sk |
| 依赖 | **M5 已发布**（`main` / `m5`） |
| 版本 | **v1.1**（2026-12-02，D-065：冻结 `lan/info` 接口、前端构建参数、多设备验收移到 063） |

## 1. 用户要的体验（原话整理，D-064）

1. 我和朋友各用一台电脑，连同一个 Wi-Fi。**我在自己的电脑上启动一套试玩服务**，他打开我给的地址，就能和我进入同一个世界。
2. 我的电脑同时是服务器和客户端：我也从浏览器用普通玩家账号进入；两人各有角色，规则相同。
3. 能看见彼此、走近、互发消息、成为好友；**各自在自己的电脑上配对自己的 Agent**，独立托管与收回；两边同时托管也能互动，一方接管只影响自己。
4. **一份简短说明**照着做就能开服、把地址发给朋友。

## 2. 技术方案（Claude 决定）

| 部分 | 方案 |
|---|---|
| 进程 | **一个进程**：后端 fat jar（`sbt assembly`）同时提供 API、WebSocket 与前端静态文件（`vite build` 产物打进 jar，`/` 以外的未知路径回退到 `index.html`）。前端只用相对路径，天然同源 |
| 数据库 | **内嵌 PostgreSQL**（`io.zonky.test:embedded-postgres`，含 Windows / macOS / Linux 二进制），数据放在 `~/.ahc-lan/pgdata`；Flyway 照常迁移。用户不需要安装数据库 |
| 运行时 | 需要 **Java 21+**（启动脚本检查版本，缺失时打印下载地址后退出）。Agent 端需要 Node.js 20+（与现在相同） |
| 监听 | `0.0.0.0:8765`（端口可用 `--port` 改）。启动后打印本机所有私有 IPv4 地址，形如「把这个地址发给朋友：http://192.168.1.23:8765」 |
| 同源检查 | 新增「局域网模式」：`AHC_LAN=true` 时，WebSocket 与 CSRF 的 Origin 检查改为「Origin 的主机名与端口等于本次请求的 Host」，并且只接受 `localhost`、`127.0.0.1` 与私有网段（10/8、172.16/12、192.168/16）；Cookie `Secure=false`、`SameSite=Lax` |
| Agent 接入 | 服务器在 `/skill/` 下提供 `SKILL.md`、`ahc.mjs`、`tools.json` 的只读副本；「我的 Agent」页生成的提示词里，Skill 链接与服务器地址都写**浏览者当前访问用的地址**（朋友看到的就是 `http://192.168.x.x:8765`）。CLI 已接受 `http://` 服务器，无需改动；若有 https 限制须放开私有网段 |
| 启动脚本 | `scripts/lan/start.ps1`（Windows）与 `scripts/lan/start.sh`（macOS / Linux）：检查 Java → 首次运行时构建或直接使用发布的 `ahc-lan.jar` → 启动 → 打印地址；`--reset` 清空数据 |
| 防火墙 | Windows 首次启动时系统会弹「是否允许 Java 访问网络」：说明里写「勾选专用网络并点允许」。macOS 同理 |
| 打包 | `scripts/lan/build.ps1` / `build.sh` 产出 `dist/ahc-lan/`：`ahc-lan.jar`、两个启动脚本、`LAN-PLAY.md`。在 GitHub Release 或仓库说明中写明如何获取。**前端用 `VITE_AHC_SKILL_URL=/skill/SKILL.md` 构建**（v1.1） |
| 局域网地址接口（v1.1，冻结） | `GET /api/v1/lan/info` → `{ "urls": string[] }`，公开、无需登录、不计入限流；`urls` 与开服终端打印的「发给朋友」地址相同（`http://<私有 IPv4>:<端口>`，按网卡顺序）；非局域网模式返回 `{"urls": []}`。导出到契约并生成前端类型 |

## 3. 白名单

- `backend/**`（局域网模式、静态文件服务、内嵌数据库、`/skill/`、`build.sbt` 的 assembly 与依赖）
- `scripts/lan/**`（新建）、`deploy/**`、`agent-skill/**`（如需）
- `LAN-PLAY.md`（仓库根目录；Codex 按实际脚本编写，Claude 补充界面说明）
- `frontend/e2e/**`、`contract/**`、`frontend/src/generated/**`
- 前端改动由 Claude 的 F5 完成，**已按冻结接口先行实现**（「邀请朋友」：`invite-friend` → `invite-url` / `invite-copy`；「我的 Agent」页提示词使用当前地址）。契约导出后若前端类型检查失败，按 PROTOCOL 标 `BLOCKED` 等 Claude 适配。
- `collab/reports/062_*`、`collab/reports/attachments/062/**`

## 4. `LAN-PLAY.md` 的内容（必须覆盖，用户只读这一页）

1. 准备：Java 21（下载链接）、两台电脑连同一个 Wi-Fi；要用 Agent 的人装 Node.js。
2. 开服：一条命令（Windows / macOS 各一行），看到「把这个地址发给朋友」。
3. 朋友：在浏览器打开那个地址，注册账号，进入世界。
4. 各自接入 Agent：在「我的 Agent」页生成配对码，把页面给出的提示词交给自己的 Agent（Codex 等）；浏览器里切换「交给我的 Agent」与「收回」。
5. 常见问题：朋友打不开（防火墙、不在同一网络、地址抄错）；想重新开始（`--reset`）；关服（Ctrl+C）。

## 5. 验收

| # | 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` + 新增的局域网模式单测（Origin 检查：同主机放行、外网 Origin 拒绝、公网 Host 拒绝；`lan/info` 在两种模式下的返回） | 通过 | 输出 |
| A2 | 在一台干净的 Windows 机器上：只装 Java 21，按 `LAN-PLAY.md` 开服 | 一条命令启动；打印局域网地址；内嵌数据库初始化成功；`--reset` 可清空 | 终端输出 |
| A3 | 开服后用本机私有 IPv4 地址（不是 `localhost`）从浏览器打开：注册、进入世界、WebSocket 连上；`/skill/SKILL.md`、`ahc.mjs`、`tools.json` 可下载；「我的 Agent」提示词里的 Skill 链接与服务器地址都是这个 IPv4 地址；「邀请朋友」显示的地址与终端一致 | 全部成立 | 截图 + 输出 |

> v1.1：原 A3（两台设备互动）与 A4（两个 Agent 同时托管）移到 **063**，只做一次；原 A5 的「已验证 / 留给用户的清单」同样由 063 的回执给出。

## 6. 回执要求

- 写明 A3 / A4 实际用的是两台物理设备、两台虚拟机还是同机两个浏览器，以及各自 IP。
- 附 `LAN-PLAY.md` 全文链接，Claude 评审措辞。
