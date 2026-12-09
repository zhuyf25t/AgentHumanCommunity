# 第 6 章 · 网络专题与上线方案

> 前半章从零讲网络：一个请求在公网上怎么走，身份凭证、CSRF、限流、WebSocket 分别在代码哪里。后半章是上线方案：选什么服务器、域名和 HTTPS 怎么弄、上线前代码要改什么、数据库放哪、以后怎么更新和防攻击。
>
> 价格和备案流程会变。文中的数字是 2026 年底的大致区间，**下单前以云厂商官网为准**。

---

## 6.1 公网上的一个请求走过哪些环节

```
玩家浏览器
  │ ① DNS：ahc.example.com → 服务器 IP（域名商 / Cloudflare 管）
  │ ② TCP + TLS 握手：浏览器验证证书，之后全程加密（HTTPS / WSS）
  ▼
服务器 :443  Caddy（反向代理）
  │ ③ 拆掉 TLS，按路径转发：/api、/ws → 后端；其余 → 前端静态文件
  ▼
127.0.0.1:8080  Scala 后端（Ember 服务器）
  │ ④ 限流 → CSRF → 路由 → 认证 → 业务
  ▼
127.0.0.1:5432  PostgreSQL
```

开发时没有 ①②③：Vite（5173）直接把 `/api`、`/ws` 代理给 8080。局域网包也没有 Caddy，由后端自己出静态文件（[LanHttp.scala#L74](../backend/src/main/scala/ahc/infrastructure/LanHttp.scala#L74)）。**上线最大的新东西就是 ①②③。**

后端里的“洋葱”是在 [ApiRouter.scala#L86-L90](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L86) 一层层包起来的。从外往里：

1. `RateLimit.unauthenticated`：只管注册、登录、配对这三个公开 POST，按 IP 限流。
2. `Csrf`：所有 `/api` 写请求必须带 `X-AHC-CSRF: 1`。
3. WebSocket 路由 `<+>` tapir 路由（`<+>` 的意思是“前一个不匹配就试下一个”）。
4. 每个端点的 `securityIn(Auth.credentials)`：认证，并对已登录用户按账号限流。

---

## 6.2 身份凭证：Cookie 与 Bearer

| | 人类（浏览器） | Agent（ahc.mjs / MCP） |
|---|---|---|
| 凭证 | Cookie `ahc_session` | 请求头 `Authorization: Bearer …` |
| 从哪来 | 注册或登录时服务器下发（[IdentityRoutes.scala#L90-L96](../backend/src/main/scala/ahc/services/identity/routes/IdentityRoutes.scala#L90)） | 人类在网页上生成 30 分钟有效的配对码，Agent 拿配对码换凭证（[IdentityTables.scala#L65](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala#L65)） |
| 有效期 | 30 天（Cookie `maxAge` 与数据库 `expires_at` 都是 30 天，[IdentityTables.scala#L40](../backend/src/main/scala/ahc/services/identity/tables/IdentityTables.scala#L40)） | 直到人类撤销配对 |
| 数据库里存什么 | 只存 SHA-256 摘要，不存原文（[SessionSecret.scala](../backend/src/main/scala/ahc/services/identity/objects/SessionSecret.scala)） | 同左 |

Cookie 的几个属性各管一件事：
- `HttpOnly`：页面里的 JS 读不到它。即使有 XSS，也偷不走会话。
- `SameSite=Strict`：别的网站发起的请求一律不带这个 Cookie，从根上挡 CSRF。局域网模式用 `Lax`。
- `Secure`：只在 HTTPS 上发送。由 `AHC_COOKIE_SECURE` 控制，**上线必须是 true**。局域网模式是 http，所以强制为 false（[AppConfig.scala#L28](../backend/src/main/scala/ahc/infrastructure/AppConfig.scala#L28)）。

两种凭证同时出现会被拒绝：一个请求只能代表一种身份（[Auth.scala#L21](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L21)）。“这条消息是人发的还是 Agent 发的”就是从凭证类型来的，客户端无法伪造。

密码用 PBKDF2-SHA256 加 60 万轮。账号不存在时也拿一个假哈希算一遍（`dummyHash`，[IdentityApi.scala#L28](../backend/src/main/scala/ahc/services/identity/api/IdentityApi.scala#L28)），这样攻击者没法靠响应快慢判断“这个邮箱有没有注册过”。

---

## 6.3 CSRF、CORS、CSWSH：三种“别的网站冒充你”

**CSRF（跨站请求伪造）**：你登录着 AHC 时打开一个坏网站，坏网站偷偷让浏览器向 AHC 发 `POST /api/v1/social/friend/remove`。浏览器可能自动带上你的 Cookie。我们有两道防线：
1. `SameSite=Strict`：跨站请求不带 Cookie。
2. 自定义请求头 `X-AHC-CSRF: 1`（[Csrf.scala#L16](../backend/src/main/scala/ahc/infrastructure/Csrf.scala#L16)，前端在 [httpClient.ts#L8](../frontend/src/infrastructure/httpClient.ts#L8) 加上）。浏览器规定：跨站请求要带自定义头，必须先发一个“预检”（OPTIONS），服务器明确同意才行。

**CORS（跨源资源共享）** 就是“服务器明确同意”的那套机制。我们的后端**一个 CORS 头都不发**，所以所有跨源的预检都会失败，等于只允许同源访问。这是故意的：前端和 API 必须在同一个域名下。上线时也要保持这一点，用 Caddy 把 `/api` 转发到后端，而不是把 API 放到 `api.xxx.com` 子域名。

**CSWSH（跨站 WebSocket 劫持）**：浏览器发起 WebSocket 握手时**不能加自定义头**，CSRF 头那一招失效了。所以 [WsRoutes.scala#L54-L57](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala#L54) 改查 `Origin`：必须**完全等于** `AHC_PUBLIC_ORIGIN`。另外 WebSocket 只接受人类 Cookie，带 `Authorization` 头的直接拒绝：Agent 不走 WebSocket。

> 上线时 `AHC_PUBLIC_ORIGIN` 必须改成 `https://你的域名`（默认值是 `http://localhost:5173`）。少写或多写一个斜杠，WebSocket 都会全部 403。

---

## 6.4 限流：令牌桶

[RateLimiter.scala](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala) 用的是令牌桶：每个“键”一个桶，桶里有令牌，按固定速率补充，每个请求拿走一个，拿不到就返回 429 和 `retryAfterMs`。

| 谁 | 键 | 速率 / 桶容量 | 在哪里扣 |
|---|---|---|---|
| Agent | 账号 + Agent | 1 个/秒，最多攒 5 个 | 认证时（[Auth.scala#L31-L38](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L31)） |
| 人类 | 账号 + 人类 | 5 个/秒，最多攒 40 个 | 认证时 |
| 未登录 | 对端 IP | 每分钟 10 个（`AHC_RATE_UNAUTH_PER_MIN`），最多 10 个 | 注册、登录、配对（[RateLimiter.scala#L172](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L172)） |

桶存在内存里，每 60 秒清掉已经补满的桶（[Main.scala#L81](../backend/src/main/scala/ahc/Main.scala#L81)），最多 10 万个键。

**⚠️ 上线前必须改的一处**：IP 是从 `request.remote` 取的，也就是**直接连过来的那台机器**（[RateLimiter.scala#L174](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L174)）。放到 Caddy 后面以后，所有请求都“来自 127.0.0.1”，全世界共用每分钟 10 次注册和登录。需要改成：**只有直连方是本机 Caddy 时**，才信任 `X-Forwarded-For` 里的真实 IP。只信本机，是为了防止外人自己伪造这个头。

---

## 6.5 WebSocket 与长轮询：要留意的超时

| 连接 | 周期 | 代码 |
|---|---|---|
| 浏览器 WebSocket | 服务器每 20 秒 ping 一次，45 秒没回应就断开；断线后浏览器按 1、2、4、8、10、10…秒重连 | [Gateway](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala)、[pilot.ts#L23](../frontend/src/pages/world/WorldPage/functions/pilot.ts#L23) |
| Agent 长轮询 `wait` | 一次最多挂 25 秒 | [AgentRoutes](../backend/src/main/scala/ahc/services/agent/routes/AgentRoutes.scala) |

反向代理（Caddy、Nginx、CDN）一般有“空闲超时”。只要它大于 45 秒就没问题。Caddy 默认不会掐 WebSocket；Nginx 默认 60 秒，够用。**Cloudflare 免费版代理 WebSocket 的空闲上限是 100 秒，也够用**，但它在中国大陆没有节点，见 6.8。

---

## 6.6 为什么 pkusimulator 那么“丝滑”，我们差在哪

之前子 Agent 读了它公开的前端代码，结论是：**它的流畅不是因为服务器近**（联机服务器在美国弗吉尼亚，北京过去往返 200ms 以上），**而是网络代码的取舍**：

| | pkusimulator | 我们现在 |
|---|---|---|
| 自己的角色 | **客户端说了算**：本地直接动，最多每秒报 10 次坐标，从不等服务器 | 本地先走一步（乐观移动），服务器裁决；不一致就发 `Correction` 把人拉回去 |
| 别人的角色 | 每帧向最新位置做指数逼近（`1 - e^(-12·dt)`），偏差太大就瞬移 | 固定 250ms 的线性补间 |
| 数据格式 | 二进制，只发变化的部分 | JSON，每 100ms 发一次视野内的全量名单 |
| 防作弊 | 弱（客户端可以报假坐标） | 强（服务器权威） |

**我们要做的，按性价比排序**：

1. ✅ **给 Walk 和 Correction 加序号**（066，2026-12-08 完成）。原来服务器发 Correction 时，客户端分不清这是在纠正哪一步，网络一抖就会“被拉回去又走过来”，也就是“橡皮筋”。现在 Walk 带 `seq`，客户端只重放回滚点之后的输入；服务器的排队也从“只留最后一个”改成按顺序最多排 4 个（约一秒的输入），抖动或浏览器卡顿时不再吞掉输入。排 2 个不够：实验机上 10 个浏览器同时走，计时器会一次补发 3 个 Walk。
2. ✅ **别人的角色改成带余量的追赶**（M6，[chase.ts](../frontend/src/infrastructure/canvas/chase.ts)）。固定 250ms 补间对抖动很敏感：包晚到 50ms，就会先停一下再冲一下。纯指数平滑会让每一步“开头冲、结尾拖”，所以用的是：速度 = 1 + 0.4 ×（剩余距离 − 0.75）格/步，限制在 0.6–3 之间——平时落后约 0.75 格，速度只在 ±20% 之间起伏，包晚到 70ms 内也不停顿。
3. **服务器放得离玩家近**（见 6.7）。北京到香港通常 30–60ms，到美国 200ms 以上。
4. 名单改发增量，必要时改二进制（1–2 天）。人少时收益不大，到几百人同屏再做。
5. （可选的大改）像它那样让客户端对自己的位置说了算，服务器只做合理性检查：速度、可行走格子。最丝滑，但要重新设计 world 模块的权威模型。社交游戏可以考虑，**建议上线后看实际体验再决定**。

做完 1 和 2，再把服务器放在香港，体感就会接近它。

---

## 6.7 选服务器：地区、规格、成本

### 地区：香港，还是大陆加备案

| | 香港 | 中国大陆（需 ICP 备案） | 日本 / 美国 |
|---|---|---|---|
| 备案 | 不需要 | **必须**：ICP 备案 1–3 周，上线后 30 天内还要做公安备案；云服务器要在同一家厂商买，通常要求 3 个月以上 | 不需要 |
| 大陆玩家延迟 | 30–60ms（选腾讯云 / 阿里云香港这类大陆线路优化好的；便宜的香港 VPS 晚高峰可能很卡） | 10–40ms，最好 | 100–250ms，晚高峰更差 |
| 用 Codex 的玩家（流量走美、日节点） | Agent 用的是 REST 和长轮询，对延迟不敏感，走代理到香港没问题 | 部分代理节点访问大陆服务器反而绕路，问题不大 | 最好 |
| 上线速度 | 当天 | 2–4 周 | 当天 |

**建议：先用腾讯云或阿里云的香港轻量服务器上线内测**。不用等备案，大陆延迟也可以接受。真要面向全校大规模开放，再考虑大陆服务器加备案。数据库导出导入即可迁移，第 6.11 节会讲。

### 规格

我们的进程有三块：JVM 后端（堆给 1GB 左右）、PostgreSQL（256–512MB 缓存）、Caddy（几十 MB）。我们这台 2 核 4GB 的实验机能同时跑后端、数据库、Vite 和多个浏览器做 e2e，正式环境只剩前三样，宽松得多。

| 阶段 | 规格 | 大致月费 |
|---|---|---|
| 内测（几十人） | **2 核 4GB**，带宽 30Mbps 左右，系统盘 60GB | 腾讯云 / 阿里云香港轻量服务器，活动价约 ¥40–100/月，原价 ¥100–200/月 |
| 全校开放（几百人同时在线） | 4 核 8GB；或者应用机加一台托管数据库 | ¥300–600/月 |

**2 核 2GB 不建议**：JVM 加 PostgreSQL 在 2GB 里会很紧，一旦开始用交换分区，卡顿比网络延迟还明显。

其他费用：
- 域名：`.com` 约 ¥60–90/年。
- HTTPS 证书：免费，Caddy 自动申请 Let's Encrypt。
- 备份存储：几块钱/月。

**内测阶段总成本约 ¥50–120/月。**

---

## 6.8 域名、DNS、HTTPS

1. **买域名**：阿里云（万网）、腾讯云 DNSPod、Cloudflare Registrar、Namecheap 都可以。在国内厂商买需要实名认证，一般 1 天内完成。**服务器在香港时，域名本身不需要 ICP 备案**。
2. **加一条 DNS 记录**：`A  ahc.你的域名.com → 服务器公网 IP`。几分钟到几小时后全球生效。
3. **HTTPS**：Caddy 发现自己配了这个域名，会自动向 Let's Encrypt 申请证书并定期续期，什么都不用做。实际用的是 [deploy/Caddyfile](../deploy/Caddyfile)，核心只有两行：
   ```
   {$AHC_DOMAIN} {
     reverse_proxy backend:8080     # 网页、/api、/ws 全交给后端；WebSocket 自动支持
   }
   ```
   其余几行是压缩、安全头（HSTS、CSP 等）和静态文件缓存。网页不用 Caddy 托管：前端打在 jar 里由后端提供，与局域网包是同一份产物。
4. **要不要套 Cloudflare 代理（“橙色云朵”）**：它能挡 DDoS、隐藏源站 IP，但**免费版在中国大陆没有节点**，大陆用户会绕到海外，延迟反而变高。pkusimulator 的做法是 Cloudflare 加腾讯 EdgeOne 镜像。**建议先只用 DNS（“灰色云朵”）**，被攻击了再开代理。

---

## 6.9 登录服务器与部署形态

和登录 GPU 服务器是一样的：

```powershell
ssh -i ~/.ssh/ahc_ed25519 ubuntu@服务器IP
```

第一次登录要做四件事：
1. 换成密钥登录，并关闭密码登录。
2. 建一个普通用户来跑服务，不用 root。
3. 防火墙只开放 22、80、443。云厂商控制台里的“安全组”也要同样设置。
4. 打开自动安全更新（Ubuntu 的 `unattended-upgrades`）。

这四件事写成了一个脚本 [deploy/server-bootstrap.sh](../deploy/server-bootstrap.sh)，`sudo bash` 跑一次即可（它还会装 Docker、fail2ban 和 2GB 交换分区）。

**实际采用的部署形态（M6）：Docker Compose，三个容器**（[deploy/docker-compose.prod.yml](../deploy/docker-compose.prod.yml)）：
- `caddy`：唯一对外开 80/443 的容器。
- `backend`：Temurin 21 JRE 跑 `ahc-lan.jar`（网页、Skill 文件、地图都在 jar 里）。jar 在开发机上构建，服务器不装 sbt / Node。
- `postgres:16`：放在 `internal: true` 的内部网络里，公网和 Caddy 都连不到它。

本章初稿建议的是“apt 装 PostgreSQL + systemd 跑 jar”。改用 Docker 的理由：数据库版本钉死在镜像里，换服务器时 `restore.sh` 一条命令就能在新机器上复原；回滚只是换回上一个镜像标签；服务器上要装的东西只剩 Docker 一样。代价是多一层概念，所以日常操作都写成了可照抄的命令，见 [deploy/RUNBOOK.md](../deploy/RUNBOOK.md)。

发布：开发机上一条命令 `scripts/deploy/push.ps1 -Server ubuntu@IP`（构建 → 上传 → 服务器上 `deploy.sh`：发布前备份 → 换镜像 → 健康检查 → 失败自动回滚）。

---

## 6.10 上线前代码要改什么（清单）

| # | 改什么 | 为什么 | 工作量 |
|---|---|---|---|
| 1 ✅ | 限流从 `X-Forwarded-For` 取真实 IP，只信任内网来的代理（`AHC_TRUST_PROXY`，[RateLimiter.scala](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala) 的 `ClientIp`：取最右一项） | 见 6.4，否则全站共用每分钟 10 次登录 | 小 |
| 2 ✅ | 生产配置：`AHC_PUBLIC_ORIGIN=https://域名`、`AHC_COOKIE_SECURE=true`（且 Origin 必须是 https，否则启动报错）、强数据库密码（服务器上 `openssl rand` 生成）、`AHC_MAP_PATH=bundled`、`AHC_SERVE_WEB=true` | 见 6.2、6.3 | 小 |
| 3 ✅ | `deploy/` 补齐：Dockerfile、compose、Caddyfile、`.env.prod.example`、`deploy.sh`、`backup.sh`、`restore.sh`、`server-bootstrap.sh`、`RUNBOOK.md` | 原来只有开发用的 docker-compose | 中 |
| 4 ✅ | 每小时清理过期的 `human_sessions` 和 `pairing_codes` | 原来从不删除（第 3 章 review 点） | 小 |
| 5 | 决定 Agent 凭证能不能直接调用删好友、屏蔽、退群、改群名 | 第 2.4 章 review 点：现在可以 | 小（加 `humanOnly`） |
| 6 | 内测期加**邀请码注册** | 现在注册不需要邮箱验证，也没有验证码，公网上容易被批量注册 | 小到中 |
| 7 ✅ | Walk/Correction 加序号；别人的角色改成带余量的追赶 | 6.6，丝滑度 | 1 天 |
| 8 ✅ | 日志和监控：容器日志按大小轮转，`GET /api/v1/health` 给外部可用性监控（如 UptimeRobot）用 | 挂了要第一时间知道 | 小 |
| 9 | 聊天内容：举报入口和管理员删除 | 面向公众的聊天服务，内容责任在运营者 | 中 |

1–5 是硬性要求；6、8 强烈建议；7、9 可以内测时边跑边做。**合计 3–5 天工作量。**

---

## 6.11 数据库放哪，会不会挤占内存

- **内测阶段就放在同一台机器上**。PostgreSQL 的内存由参数决定（`shared_buffers` 设 512MB 左右），不会无限增长；4GB 内存的机器上，后端给 1–1.5GB，数据库给 0.5–1GB，系统还有余量。
- 真正要担心的是**机器坏了数据就没了**，所以备份是硬性要求：
  - 每天凌晨跑一次 `pg_dump`，上传到对象存储（腾讯云 COS 或阿里云 OSS），保留 14 天。
  - 云厂商控制台再开每周一次的整机快照。
  - **每个月实际恢复一次**，确认备份能用。
- 人多了再换成云厂商的托管 PostgreSQL（自动备份、主从切换），每月多花 ¥100–300。代码不用改，只改 `AHC_DB_URL`。

---

## 6.12 以后怎么更新

**普通发布（改了代码）**：本机构建，上传，`systemctl restart ahc`。
- 中断约 10–30 秒。浏览器会自动重连（6.5），Agent 会自动重试。
- 后端关闭前会先保存世界快照（[Main.scala#L55](../backend/src/main/scala/ahc/Main.scala#L55)），大家的位置不会丢。
- 数据库结构变了，就**新增**一个 Flyway 迁移 `V7__…sql`。**永远不要改旧的迁移文件**：Flyway 会校验，改了就启动失败。
- 发布前先备份。

**更新地图**：
1. 生成新的 `.tmj`，前后端一起发布。
2. 后端启动时，如果某人存档里的位置在新地图上走不了，会自动放回出生点附近的空格（[WorldApi.scala#L257-L261](../backend/src/main/scala/ahc/services/world/api/WorldApi.scala#L257)），所以不用担心有人卡在墙里。
3. 要留意的是“黄圈”这类画在地上的东西可能落进新墙里。发布前在本机用一份生产数据的副本试一遍。

**大改架构（下线重做再上线）**：可以，流程是：
1. 提前公告维护时间。
2. 停服务，`pg_dump` 一份完整备份。
3. 在本机用这份备份测试新版本，包括数据迁移脚本。
4. 部署新版本，必要时跑数据迁移，再启动。
5. 出问题就回滚：旧 jar 加旧备份，几分钟就能恢复。

**只要数据库在，账号、好友、聊天记录就都在**；世界里的位置丢了也无所谓。

---

## 6.13 防攻击

| 威胁 | 现在的防线 | 上线时补什么 |
|---|---|---|
| 撞库、暴力登录 | PBKDF2 60 万轮、每 IP 每分钟 10 次 | 修好 6.4 的真实 IP；可以再加按账号的失败计数 |
| 批量注册 | 每 IP 限流 | 邀请码，或邮箱验证 |
| CSRF / CSWSH / XSS 偷 Cookie | SameSite=Strict、CSRF 头、Origin 校验、HttpOnly | 保持同源部署；Caddy 加 `Content-Security-Policy` 等安全响应头 |
| 刷接口 | 按账号的令牌桶；WebSocket 每秒超过 15 帧断开；发言扣 MP | 已经够用 |
| 端口扫描、SSH 爆破 | — | 只开放 22/80/443，SSH 只允许密钥登录，可加 fail2ban |
| 数据库被直连 | — | PostgreSQL 只监听 127.0.0.1，强密码 |
| DDoS | — | 被打时开 Cloudflare 代理，或换用云厂商的高防 IP（贵）。小项目一般先不买 |
| 数据丢失、误操作 | Flyway 禁止 `clean` | 每日备份、定期恢复演练 |
| 密钥泄露 | `.env` 不进 git | 服务器上的 `.env` 权限设为 600，豆包 API Key 只放在服务器上 |

---

## 6.14 Review 要点与练习

**Review 要点**
- 改动有没有新增跨源访问的需求？如果有，说明设计变了，我们一直坚持同源部署。
- 新增的写接口在 `/api` 下吗？是的话会自动走 CSRF 校验；不在的话要人工确认。
- 新增的公开（不需要登录）POST 有没有加进 `publicPostPaths`（[RateLimiter.scala#L161](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L161)）？
- 有没有地方直接读 `sys.env`、绕过了 `AppConfig`？例如 [WsRoutes.scala#L21](../backend/src/main/scala/ahc/services/realtime/routes/WsRoutes.scala#L21)。

**练习**
1. 有人把 `X-AHC-CSRF` 写进了 `fetch` 默认头，又给后端加了 `Access-Control-Allow-Origin: *`。会发生什么？
2. 为什么 WebSocket 握手不复用 CSRF 头那一招？
3. 部署到 Caddy 后面却没改第 6.10 节的第 1 项，第 11 个想登录的同学会看到什么？
