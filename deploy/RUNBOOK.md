# RUNBOOK · 线上服务器的日常操作（M6 W6）

每一步都是可以照抄的命令。约定：

- 服务器：腾讯云轻量应用服务器（香港），Ubuntu 24.04，登录用户 `ubuntu`，只允许 SSH 密钥登录。
- 部署目录：`/srv/ahc`。里面有 `docker-compose.prod.yml`、`Caddyfile`、`.env`（秘密，只在服务器上）、`releases/`（每次发布的 jar）、`backups/`（数据库备份）、`current-tag` / `previous-tag`（现在和上一个版本的提交号）。
- 下文 `<IP>` 是服务器公网 IP，`<域名>` 是 `.env` 里的 `AHC_DOMAIN`。
- 在 `/srv/ahc` 里，`dc` 是下面这个命令的简写（第一次登录时执行一次 `echo "alias dc='docker compose -f /srv/ahc/docker-compose.prod.yml'" >> ~/.bashrc && . ~/.bashrc`）：
  ```bash
  docker compose -f /srv/ahc/docker-compose.prod.yml
  ```
  `dc` 需要知道版本号：`export AHC_IMAGE_TAG=$(cat /srv/ahc/current-tag)`（也可以写进 `~/.bashrc`）。

## 0. 三个容器是什么

| 容器 | 作用 | 对外 |
|---|---|---|
| `caddy` | HTTPS 证书（自动申请、自动续期）、http 跳 https、反向代理、安全头 | 80、443 |
| `backend` | 游戏服务器（Java），网页和 Agent Skill 文件也由它提供 | 不对外 |
| `postgres` | 数据库，数据在 Docker 卷 `ahc_pgdata` 里 | 不对外，只在内部网络 |

## 1. 首次开服

前提：所有者已按 [OWNER-SERVER-SETUP.md](OWNER-SERVER-SETUP.md) 买好服务器、域名，DNS 的 A 记录指向 `<IP>`，云控制台防火墙开了 22 / 80 / 443，部署公钥已加进服务器。

1. **在开发机上**把部署文件传上去（只传脚本，不发布）：
   ```powershell
   scp -i $HOME\.ssh\ahc_deploy deploy\server-bootstrap.sh ubuntu@<IP>:/tmp/
   ```
2. **在服务器上**初始化（装 Docker、防火墙、只允许密钥登录、fail2ban、自动安全更新、交换分区、建 `/srv/ahc`）：
   ```bash
   sudo bash /tmp/server-bootstrap.sh
   exit
   ```
   重新 `ssh` 登录一次（docker 用户组生效）。
3. **在服务器上**从 GitHub 构建发布包（推荐；开发机直传 250 MB 的 jar 到香港实测只有约 20 KB/s）：
   ```bash
   scp -i $HOME\.ssh\ahc_deploy deploy\build-on-server.sh ubuntu@<IP>:/srv/ahc/   # 在开发机上，只有第一次需要
   cd /srv/ahc && bash build-on-server.sh m6                                      # 在服务器上，约 4 分钟
   ```
   网络好的时候也可以在开发机上 `powershell -File scripts\deploy\push.ps1 -Server ubuntu@<IP>`（本地构建再上传；没有 `.env` 时最后一步会停下）。
4. **在服务器上**填 `.env`（数据库密码在服务器上生成，不经过聊天）：
   ```bash
   cd /srv/ahc
   cp .env.prod.example .env && chmod 600 .env
   sed -i "s/^AHC_DB_PASSWORD=.*/AHC_DB_PASSWORD=$(openssl rand -hex 24)/" .env
   nano .env        # 把 AHC_DOMAIN 改成 <域名>；有对象存储就填 AHC_BACKUP_S3_*
   ```
5. **发布**：在服务器上 `bash deploy.sh <提交号>`（第 3 步最后一行会给出完整命令；提交号是 `releases/` 里的目录名）。看到「发布成功」后浏览器打开 `https://<域名>`。
6. **每天自动备份**（北京时间 12:17，即 UTC 04:17）：
   ```bash
   (crontab -l 2>/dev/null; echo '17 4 * * * cd /srv/ahc && bash backup.sh >> backups/backup.log 2>&1') | crontab -
   bash /srv/ahc/backup.sh first        # 立刻备份一次，确认能用
   cat /srv/ahc/backups/last-status     # 应该是 ok ...
   ```
7. **外部可用性探测（可选）**：在 UptimeRobot 一类免费服务里加一个 HTTP 监控，地址 `https://<域名>/api/v1/health`，间隔 5 分钟。

## 2. 发布新版本

代码已提交并推送到 GitHub（打好标签，例如 `m7`）后，在服务器上：

```bash
cd /srv/ahc && bash build-on-server.sh m7 && bash deploy.sh <上一步给出的提交号>
```

（或在开发机上 `powershell -File scripts\deploy\push.ps1 -Server ubuntu@<IP>`：本地构建再上传，网络慢时很久。）

`deploy.sh` 会：打镜像 → 发布前备份 → 换新版本 → 检查健康 → **失败自动换回上一个版本**。玩家会断线几秒，浏览器会自动重连。

只改了部署文件（`Caddyfile`、`docker-compose.prod.yml`）而 jar 没变时，加 `-SkipBuild`。

## 3. 回滚

**自动回滚**已经包含在发布里。手动回到上一个版本：

```bash
cd /srv/ahc && bash deploy.sh "$(cat previous-tag)"
```

如果新版本带了数据库迁移（`backend/src/main/resources/db/migration/` 里多了 `V*.sql`），旧版本可能读不了新结构。这时用发布前的备份恢复（见第 5 节），备份文件名是 `backups/ahc-<时间>-before-<新提交号>.dump`。

## 4. 查看状态与日志

```bash
cd /srv/ahc && export AHC_IMAGE_TAG=$(cat current-tag)
dc ps                                  # 三个容器都应该是 Up (healthy)
curl -s https://<域名>/api/v1/health   # {"ok":true}
dc logs --tail 100 backend             # 游戏服务器日志
dc logs --tail 50 caddy                # 证书与访问日志
cat backups/last-status                # 最近一次备份
df -h / && free -h                     # 磁盘与内存
docker stats --no-stream               # 每个容器的 CPU / 内存
```

日志按大小自动轮转（每个容器最多 5 × 20 MB），不会塞满磁盘。

## 5. 从备份恢复

```bash
cd /srv/ahc
ls -lt backups/*.dump | head          # 选一个备份
bash restore.sh backups/ahc-20261208T041700Z.dump
```

脚本会再三确认（输入 `yes`），先做一份「恢复前」备份，再覆盖数据库并重启游戏服务器。

备份只在对象存储里时，先下载回来：在 COS 控制台下载 `db/` 下的文件，用 `scp` 传到服务器的 `/srv/ahc/backups/`。

## 6. 重启

```bash
cd /srv/ahc && export AHC_IMAGE_TAG=$(cat current-tag)
dc restart backend      # 只重启游戏服务器（玩家断线几秒）
dc up -d                # 容器被停掉后重新拉起
sudo reboot             # 整台机器重启；Docker 开机自启，三个容器会自己起来
```

## 7. 换服务器

1. 旧服务器上：`bash /srv/ahc/backup.sh move`，把最新的 `.dump` 用 `scp` 下载到本地。
2. 新服务器按第 1 节做 1–5 步（`.env` 里数据库密码可以重新生成）。
3. 把 `.dump` 传到新服务器的 `/srv/ahc/backups/`，运行 `bash restore.sh backups/<文件>`。
4. 域名的 A 记录改成新 IP（几分钟到几小时生效）。Caddy 会在新机器上自动申请证书。
5. 确认新服务器正常后再退掉旧服务器。

## 8. 轮换秘密

- **数据库密码**：
  ```bash
  cd /srv/ahc && export AHC_IMAGE_TAG=$(cat current-tag)
  NEW=$(openssl rand -hex 24)
  dc exec -T postgres psql -U ahc -d ahc -c "ALTER USER ahc PASSWORD '$NEW';"
  sed -i "s/^AHC_DB_PASSWORD=.*/AHC_DB_PASSWORD=$NEW/" .env
  dc up -d backend
  ```
- **对象存储密钥**：在腾讯云 CAM 给子用户新建密钥 → 改 `.env` 的 `AHC_BACKUP_S3_*` → `bash backup.sh` 试一次 → 删掉旧密钥。
- **部署 SSH 密钥**：在 `~/.ssh/authorized_keys` 里删掉对应的那一行。

## 9. 被刷或被攻击时

- 注册 / 登录 / 配对按 IP 每分钟 `AHC_RATE_UNAUTH_PER_MIN` 次（默认 30），超了返回 429；日志里搜 `AHC_RATE_LIMIT_STATS` 看拒绝次数。
- 已登录玩家和 Agent 各有令牌桶限流，刷消息会被 429。
- 某个 IP 一直在刷：`sudo ufw insert 1 deny from <那个IP>`。
- 流量大到服务器扛不住（DDoS）：轻量服务器自带基础防护；更大的攻击需要在前面加 CDN，见 guide/06 §6.8。

## 10. 社区管理（M6.3）

在 `/srv/ahc` 下用 `bash admin.sh <命令>`，不带参数会打印用法。

- **邀请码**：`.env` 里 `AHC_INVITE_REQUIRED=true` 时注册必须填邀请码。`bash admin.sh invite new --uses 20 --days 14 --note 第一批` 生成一个，`invite list` 看用量，`invite stop <码>` 立即作废。
- **举报**：玩家在全服聊天里举报的消息会抄存 30 天（每小时自动清理过期的）。`bash admin.sh reports` 看未处理的，处理完 `reports done <编号前 8 位>`。
- **禁言**：`bash admin.sh mute <handle> <小时> [原因]` 只禁全服聊天；`unmute <handle>` 解除。私聊和圈聊不受影响，对方可以自己屏蔽。
- **封号**：`bash admin.sh ban <handle> <天数> [原因]` 会删掉他的登录会话、Agent 凭证和配对码，期间不能登录；`unban <handle>` 解封。只想断开他的 Agent 用 `revoke-agent <handle>`。
- **测试账号**：`bash admin.sh test-accounts` 列出 `@example.invalid` 的测试账号，加 `--purge` 删除其中没发过消息的（发过消息的为保持聊天记录的哈希链不删）。
- 全服聊天本身只在内存里，重启后台即清空，不需要清理。
