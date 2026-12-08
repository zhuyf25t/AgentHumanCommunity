#!/usr/bin/env bash
# 发布与自动回滚（M6 W4）。在服务器 /srv/ahc 下运行：  bash deploy.sh <提交号>
# 事先把 ahc-lan.jar 放到 releases/<提交号>/ahc-lan.jar（开发机上的 scripts/deploy/push.ps1 会做）。
#
# 步骤：打镜像 ahc-backend:<提交号> → 发布前备份 → 换上新镜像 → 轮询健康检查 →
#       失败就换回上一个镜像（current-tag 记着现在跑的，previous-tag 记着上一个）。
# 数据库迁移（Flyway）只向前：如果新版本带迁移又要回滚，按 RUNBOOK「回滚」用发布前备份恢复。
set -euo pipefail
cd "$(dirname "$0")"
TAG="${1:?用法：bash deploy.sh <提交号>}"
[[ "$TAG" =~ ^[0-9a-zA-Z._-]+$ ]] || { echo "提交号格式不对：$TAG" >&2; exit 1; }
[[ -s "releases/$TAG/ahc-lan.jar" ]] || { echo "缺少 releases/$TAG/ahc-lan.jar" >&2; exit 1; }
[[ -f .env ]] || { echo "缺少 .env：先按 RUNBOOK「首次开服」从 .env.prod.example 复制并填写" >&2; exit 1; }
DOMAIN="$(grep '^AHC_DOMAIN=' .env | cut -d= -f2)"
COMPOSE=(docker compose -f docker-compose.prod.yml)
OLD="$(cat current-tag 2>/dev/null || true)"

healthy() {
  # 先在容器网络里直接问后端，再从外面经 Caddy 问一次（证书、反代都要通）。
  for _ in $(seq 1 60); do
    if [[ "$(docker inspect -f '{{.State.Health.Status}}' ahc-backend-1 2>/dev/null)" == "healthy" ]] &&
       curl -fsS --max-time 5 "https://$DOMAIN/api/v1/health" >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}

echo "== 打镜像 ahc-backend:$TAG"
docker build -q -f backend.Dockerfile -t "ahc-backend:$TAG" "releases/$TAG" >/dev/null

if [[ -n "$OLD" ]]; then
  echo "== 发布前备份"
  AHC_IMAGE_TAG="$OLD" bash backup.sh "before-$TAG"
fi

echo "== 启动 $TAG（上一个：${OLD:-无}）"
export AHC_IMAGE_TAG="$TAG"
"${COMPOSE[@]}" up -d --remove-orphans

if healthy; then
  [[ -n "$OLD" && "$OLD" != "$TAG" ]] && echo "$OLD" > previous-tag
  echo "$TAG" > current-tag
  echo "发布成功：https://$DOMAIN 正在运行 $TAG"
  # 只留最近 5 个发布包与镜像。
  ls -1t releases | tail -n +6 | while read -r old; do rm -rf "releases/$old"; docker rmi "ahc-backend:$old" >/dev/null 2>&1 || true; done
  exit 0
fi

echo "!! $TAG 没有通过健康检查。最近日志：" >&2
"${COMPOSE[@]}" logs --tail 60 backend >&2 || true
if [[ -n "$OLD" ]]; then
  echo "== 回滚到 $OLD" >&2
  export AHC_IMAGE_TAG="$OLD"
  "${COMPOSE[@]}" up -d
  if healthy; then echo "已回滚到 $OLD，服务正常。新版本的问题需要修复后再发。" >&2
  else echo "回滚后仍不健康！按 RUNBOOK「回滚」用发布前备份恢复。" >&2; fi
fi
exit 1
