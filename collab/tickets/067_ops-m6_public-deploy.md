# 067 · M6 上线：公网部署、HTTPS、备份恢复与压测（总工单）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | **M6 上线**（README §16） |
| 层-模块 | ops-deploy + be-infrastructure + 前端少量 + qa |
| 依赖 | M5.2 已发布（`m5.2` = `7d35692`）；建议先完成 [066](066_be-world_walk-ack-seq.md)（见 §3 W0） |
| 状态 | **进行中（2026-12-08）**：所有者决定 Q4 = **香港**，由所有者本人按 [deploy/OWNER-SERVER-SETUP.md](../../deploy/OWNER-SERVER-SETUP.md) 租服务器、买域名（Codex 只做讲解辅导）。D-067 之下 §3 全部工作项由 Claude 做，m5.3 发布后每 30 分钟心跳推进。Q10/Q3/Q11/Q12 见该文档末尾的决定清单 |

## 1. 目标（用户视角）

1. 朋友在**任何网络**下（家里、学校、手机流量）打开 `https://<域名>`，就能注册、进入同一个世界，不需要连同一个 Wi-Fi、不需要装 Java。
2. 每个人在自己电脑上让 Agent 读取 `https://<域名>/skill/SKILL.md`，用公网地址配对、托管与收回，体验与局域网包相同。
3. 服务器重启、升级失败、磁盘损坏后，**数据能恢复**，且恢复步骤演练过。
4. 被人用脚本刷注册、刷消息时，限流挡得住，服务不崩。

## 2. 需要项目所有者决定（阻塞派发）

括号里是 Claude 的建议。账号购买、实名、备案、付款都只能由所有者本人完成；Claude 与 Codex 不代为注册账号或付款。

| # | 问题 | 选项与建议 |
|---|---|---|
| Q4 | 服务器放在哪里 | 中国大陆：域名需 **ICP 备案**（通常 1–3 周），上线后还需公安联网备案；访问快。境外（香港 / 新加坡 / 日本）：免备案、当天可上线，大陆访问延迟稍高。（**建议先用境外 2 vCPU / 4 GB 的服务器开公测**，长期面向大陆用户再备案迁移；迁移靠 §3 W3 的备份恢复，本来就要演练。） |
| Q10 | 域名 | 所有者购买一个域名，把 `A` 记录指向服务器 IP。（建议用一个短的二级域名，如 `campus.<你的域名>`，以后换服务器只改 DNS。） |
| Q3 | 注册方式 | A. 开放注册（已有按 IP 限流，零开发）；B. 邀请码注册（每人 N 个，防刷、可控人数，需前后端小改）；C. 邮箱验证码（需要邮件服务与发信域名配置）。（**建议公测先 A**，人多了或被刷再加 B；C 推迟。） |
| Q11 | 备份放在哪里 | A. 同一云厂商的对象存储（S3 兼容）；B. 服务器第二块盘 + 每周手动下载到本地。（**建议 A**：机器整台坏了也能恢复。） |
| Q12 | 服务器访问 | 所有者开通服务器后，把 **Codex 的 SSH 公钥**加到服务器（只允许密钥登录）。私钥、`.env.prod`、对象存储密钥只放在服务器与所有者手里，**任何时候不进仓库、不进回执、不出现在截图与日志里**。 |

## 3. 工作项（派发时拆成子工单，白名单届时写明）

| # | 内容 | 谁做 |
|---|---|---|
| W0 | **先做 066（Walk 逐步序号）**。公网延迟与抖动比 Vite 开发链路更大，065 r4 在开发链路上看到的「终点偏一格」到了公网会更常见。把它放在 M6 第一张 | Codex（后端 + 契约）+ Claude（前端适配） |
| W1 | **生产镜像与编排**：`deploy/backend.Dockerfile`（多阶段：`sbt assembly` → Temurin 21 JRE，非 root 运行）；`deploy/docker-compose.prod.yml`（`caddy`、`backend`、`postgres:16`，数据卷持久化，`restart: unless-stopped`，三者都有 healthcheck，Postgres 只在内部网络）；`deploy/Caddyfile`；`deploy/.env.prod.example`（只有变量名与说明）。**决定（Claude）**：前端静态文件沿用 062 的做法打进 jar，由后端提供；Caddy 只做 TLS、反代（含 WebSocket）、压缩与安全头——与局域网包是**同一份产物**，少一种部署形态。README §14.2 届时由 Claude 同步修改 | Codex |
| W2 | **生产配置与安全**：`AHC_LAN=false`；`AHC_PUBLIC_ORIGIN=https://<域名>`，WebSocket 与 CSRF 的 Origin 严格等于它；Cookie `Secure; HttpOnly; SameSite=Strict`；按 IP 的限流只信任来自 Caddy 的 `X-Forwarded-For`（直连后端的请求不得伪造 IP）；Caddy 加 `Strict-Transport-Security`、`X-Content-Type-Options`、`Referrer-Policy`、`Content-Security-Policy`（同源 + `ws(s)` 自身）；防火墙只开 22 / 80 / 443，SSH 仅密钥，`fail2ban`；复查已知问题「原生 WebSocket 客户端主动 Ping 时 `invalid UTF-8 sequence`」（看板、010_r1 §3） | Codex |
| W3 | **备份与恢复**：每天定时 `pg_dump -Fc` 上传到所选存储，保留 14 天，上传失败写日志并在健康检查里体现；`deploy/restore.sh`：从指定备份恢复到一个全新实例；恢复演练见 A7 | Codex |
| W4 | **发布与回滚**：`deploy/deploy.sh`：按提交号打镜像标签 → 发布前先做一次备份 → `compose up -d` → 轮询 `GET /api/v1/health`（含数据库连通）→ 失败自动回到上一个镜像标签。Flyway 迁移只向前：含迁移的发布在 RUNBOOK 里写明「回滚 = 恢复发布前备份」 | Codex |
| W5 | **压测**：用 `scripts/load` 对生产形态的环境（可以是同规格的临时机器）跑 100 名脚本玩家持续行走 + 20 个 Agent `wait` 循环，10 分钟；同时验证限流：超限返回 429 / 断开该连接，不影响其他人 | Codex |
| W6 | **运行与监控**：容器日志按大小轮转；磁盘、内存超阈值记录告警；外部可用性探测（所有者选一个免费服务，或先用服务器自带 cron 探测）；`deploy/RUNBOOK.md`：开服、发布、回滚、恢复、换服务器、轮换密钥，每一步写成可以照抄的命令 | Codex |
| W7 | **前端（公网形态）**：「邀请朋友」在非局域网模式（`lan/info` 返回空）下显示当前 `https` 地址；断线与重连提示、错误页在公网延迟下复查；注册页加一行简短的隐私说明链接（收集什么：邮箱、名片、消息；不公开邮箱，README §17 Q1）；若 Q3 选 B 则加邀请码输入 | Claude |
| W8 | **文档**：README §14、§16 按实际方案更新；新增 `PLAY-ONLINE.md`（给朋友看的一页：打开地址 → 注册 → 让 Agent 读取 Skill 链接） | Claude |
| W9 | **M6 里程碑验收**（§4），在候选提交 M 上、在真实服务器上执行 | Codex |

## 4. 验收（W9）

| # | 内容 | 期望 |
|---|---|---|
| A1 | 候选提交 M 上 `scripts/verify.ps1` | 退出 0 |
| A2 | `https://<域名>` | 证书有效，`http` 跳转 `https`；SSL Labs 评级 ≥ A |
| A3 | 两个账号分别从**不同网络**（其一为手机流量）注册、进入世界、互相看见、搭话、私聊、画圈到黄圈 | 全部成功；WebSocket 无异常断开 |
| A4 | 另一台电脑上的 Agent 通过公网地址下载 Skill、配对、托管、`wait` / `say`、请示主人；人类收回 | 与 M5.1 局域网体验一致 |
| A5 | 外部端口扫描；直连 Postgres；跨站 Origin 建立 WebSocket；伪造 `X-Forwarded-For` 直连后端 | 只开 22 / 80 / 443；Postgres 不可达；跨站被拒；伪造无效 |
| A6 | W5 压测 | 服务器侧 `Step` → `Status` p95 ≤ 250 ms；`Roster` ≥ 9 Hz；无非预期断线；CPU 峰值 < 70%；限流按预期生效 |
| A7 | 备份恢复演练：取前一天的备份恢复到全新实例 | 账号能登录；永久好友、群与消息完整；消息哈希链校验通过 |
| A8 | 发布演练一次、故意失败的发布一次 | 正常发布停机 ≤ 30 秒；失败时自动回滚，数据不丢 |
| A9 | 所有者照 `RUNBOOK.md` 独立完成一次重启与一次发布 | 不需要问 Claude 或 Codex 就能完成 |

全部通过后，Claude 按 PROTOCOL §12 发布 `main` 与附注标签 `m6`。

## 进度

- 2026-12-08：m5.3 发布（`main` = `m5.3` = `982308b`）。实验机负载下 m2-load A9、m45-qa-world A6/A7 卡在时间阈值：10 个浏览器在 2 核上、步长 250ms 与发送周期 250ms 相等，Walk 在一步之内挤到一起时 `queued` 被覆盖。W0 要让每个 Walk 都有明确的确认。下一步：W0。
- 2026-12-08（所有者：加紧，m6 先发，再写一步步的租服务器手册；24 小时内用 Codex 开 NPC 大规模测试）：
  - **W0 完成**（066）：Walk/Correction/Status 带 seq；服务器排队上限 2 → 4（负载下浏览器计时器一次补发 3 个 Walk，排 2 个会误判刷帧）。m2-load 10 人 × 240 步：全员 `accepted + wall = sent`、0 unexplained、0 unmatched Correction（之前 158 个错误）；剩下的只有实验机上的确认延迟（p95 270–350ms，阈值 150ms），与 m5.3 判定相同，属环境。m1-walk 2 秒走 8 格、0 Correction。别人的角色改为「带余量的追赶」（`chase.ts`），包晚到 70ms 内不停顿。
  - **W2 完成**：`AHC_TRUST_PROXY`（限流取 `X-Forwarded-For` 最右项，只信内网来源）、`AHC_SERVE_WEB`、`AHC_MAP_PATH=bundled`、Secure Cookie 要求 https Origin；`GET /api/v1/health`；每小时清理过期会话与配对码。
  - **W1/W3/W4/W6 完成**（Claude 代做，D-067）：`backend.Dockerfile`、`docker-compose.prod.yml`、`Caddyfile`、`.env.prod.example`、`server-bootstrap.sh`、`backup.sh`、`restore.sh`、`deploy.sh`（发布前备份、健康检查、自动回滚）、`scripts/deploy/push.ps1`、`RUNBOOK.md`。实验机没有 Docker：编排与 Caddy 在服务器首次部署时验证。
  - **W7/W8 完成**：公网「邀请朋友」显示 https 地址；注册页隐私说明；README §14/§16、`PLAY-ONLINE.md`、guide/06、所有者手册（含 Codex NPC 压测 `scripts/lab/npc-swarm.mjs`）。
  - Q3 先按 A（开放注册 + 按 IP 限流，生产默认每分钟 30 次）发布，被刷再加邀请码。Q12：部署公钥 `deploy/claude-deploy.pub`。
  - 剩余（服务器到手后）：W5 压测、W9 验收（§4），在真实服务器上做。
- 2026-12-08 m6 发布前最终检查（jar = ed8d85b）：m1-walk ✅（2 秒 8 格，0 Correction）、m3-acceptance ✅、m45-grid ✅ 6/6；m45-qa-world 只有 A6 超时（实验机，与 m5.3 相同）。m2-load 第一次在第 26 秒起全员收不到确认；同一 jar 单独重跑：10 人全部 `accepted + wall = 240`、0 unexplained、p95 47–110ms（已在 150ms 内），只剩 29 个单步晚到，服务器日志是 cats-effect「CPU is probably starving」。无法复现 → 记为实验机过载；W5 在真实服务器上重新压测时专门盯这一点。发布 `m6`。
- 等所有者回答：Agent 凭证能否删好友、屏蔽、退群、改群名（humanOnly）。
- 2026-12-09 首次开服：腾讯云轻量（香港，2 核 4 GB，Ubuntu 24.04），`https://campus.agenthumancommunity.cn` 运行 `m6`（e38f9f1，jar 在服务器上从 GitHub 标签构建）。server-bootstrap 完成（Docker、ufw 22/80/443、只允许密钥登录、fail2ban、自动安全更新；镜像自带 1.9G 交换分区，不再另加）。公网检查：http 308 → https；Let's Encrypt 证书有效至 2027-03-09；`/api/v1/health` 200 `{"ok":true}`；首页、SPA 路由、`/skill/SKILL.md` 200；HSTS / CSP / X-Frame-Options 都在。每日备份 UTC 04:17（本地存储，14 天）；首份备份 48K，导入临时库后 21 张表、Flyway 6 个版本齐全。开服时修了：开发机直传 250 MB jar 只有约 20 KB/s → 新增 `deploy/build-on-server.sh`；bootstrap 在 pipefail 下误报「仍允许密码登录」、在已有交换分区时重复添加；`push.ps1` 缺 BOM，Windows PowerShell 5.1 解析失败。剩余：所有者双账号验收（互相看见、走动、私聊）、W5 压测、W9 验收。

## 5. 不在 M6

多机扩容与分片、CI 自动部署（稳定后再接）、邮箱验证码（除非 Q3 选 C）、手机 App、v2 客户端签名。
