#!/usr/bin/env bash
# 新服务器一次性初始化（M6 W2）。Ubuntu 24.04，用有 sudo 权限的账号（腾讯云轻量默认是 ubuntu）运行：
#   sudo bash server-bootstrap.sh
# 可以重复运行，已经做过的步骤会跳过。做的事：
#   1. 装 Docker（官方源）与 compose 插件
#   2. 防火墙 ufw 只开 22 / 80 / 443（云控制台的防火墙也要同样设置，两层都开才通）
#   3. SSH 只允许密钥登录，禁止 root 密码登录；fail2ban 封锁反复猜密码的 IP
#   4. 自动安装安全更新；2 GB 交换分区（4 GB 内存的机器防止偶发内存不足）
#   5. 建 /srv/ahc 目录（部署文件、备份、发布包都在这里），归当前 sudo 用户
set -euo pipefail

if [[ $EUID -ne 0 ]]; then echo "请用 sudo 运行：sudo bash $0" >&2; exit 1; fi
OWNER="${SUDO_USER:-ubuntu}"
export DEBIAN_FRONTEND=noninteractive

echo "== 1/5 Docker"
if ! command -v docker >/dev/null; then
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
usermod -aG docker "$OWNER"
systemctl enable --now docker

echo "== 2/5 防火墙"
apt-get install -y ufw
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "== 3/5 SSH 与 fail2ban"
# 只有当前用户已经放了公钥，才关闭密码登录，免得把自己锁在外面。
if [[ -s "/home/$OWNER/.ssh/authorized_keys" ]]; then
  # sshd 对同一项取第一次出现的值，sshd_config.d 按文件名排序：用 00- 开头，排在云镜像的 50-cloud-init.conf 前面。
  cat > /etc/ssh/sshd_config.d/00-ahc.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
  systemctl reload ssh || systemctl reload sshd
  # 先存进变量再查：pipefail 下 `sshd -T | grep -q` 会因 grep 提前退出、sshd 收到 SIGPIPE 而误报。
  sshd_effective="$(sshd -T)"
  grep -qx 'passwordauthentication no' <<<"$sshd_effective" && echo "   已关闭 SSH 密码登录（只允许密钥）。" \
    || echo "   警告：sshd 仍允许密码登录，请检查 /etc/ssh/sshd_config.d/ 里的其他文件。"
else
  echo "   警告：/home/$OWNER/.ssh/authorized_keys 为空，暂不关闭密码登录。放好公钥后重新运行本脚本。"
fi
apt-get install -y fail2ban
cat > /etc/fail2ban/jail.d/ahc.conf <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
bantime = 1h
EOF
systemctl enable fail2ban && systemctl restart fail2ban \
  || echo "   警告：fail2ban 没有启动成功（不影响其余步骤）：journalctl -u fail2ban 查看原因。"

echo "== 4/5 自动安全更新与交换分区"
apt-get install -y unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades
# 云镜像可能自带交换分区（腾讯云 Ubuntu 24.04 有 /swap.img），已有任何交换分区就不再加。
if [[ -z "$(swapon --show --noheadings)" ]]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== 5/5 /srv/ahc"
mkdir -p /srv/ahc/releases /srv/ahc/backups
chown -R "$OWNER:$OWNER" /srv/ahc
chmod 750 /srv/ahc

echo
echo "完成。请退出 SSH 再重新登录一次（让 docker 用户组生效），然后按 RUNBOOK.md「首次开服」继续。"
