#!/usr/bin/env bash
# 从备份恢复数据库（M6 W3）。在 /srv/ahc 下运行：  bash restore.sh backups/ahc-<时间>.dump
# 会先停游戏服务器、再做一份「恢复前」备份，然后清空数据库并导入指定文件，最后启动游戏服务器。
# 换服务器时：把 .dump 文件拷到新机器的 /srv/ahc/backups/，按 RUNBOOK「换服务器」先开服，再运行本脚本。
set -euo pipefail
cd "$(dirname "$0")"
DUMP="${1:?用法：bash restore.sh backups/ahc-<时间>.dump}"
[[ -s "$DUMP" ]] || { echo "找不到备份文件：$DUMP" >&2; exit 1; }
export AHC_IMAGE_TAG="${AHC_IMAGE_TAG:-$(cat current-tag 2>/dev/null || true)}"
[[ -n "$AHC_IMAGE_TAG" ]] || { echo "找不到 current-tag：请先用 deploy.sh 发布一次" >&2; exit 1; }
COMPOSE=(docker compose -f docker-compose.prod.yml)

read -r -p "将用 $DUMP 覆盖当前数据库。输入 yes 继续：" answer
[[ "$answer" == "yes" ]] || { echo "已取消"; exit 1; }

"${COMPOSE[@]}" up -d postgres
"${COMPOSE[@]}" stop backend
bash backup.sh before-restore || echo "警告：恢复前备份失败（数据库可能是空的），继续恢复"

"${COMPOSE[@]}" exec -T postgres psql -U ahc -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS ahc WITH (FORCE);" -c "CREATE DATABASE ahc OWNER ahc;"
"${COMPOSE[@]}" exec -T postgres pg_restore -U ahc -d ahc --no-owner --exit-on-error < "$DUMP"

"${COMPOSE[@]}" up -d backend
echo "已恢复。等待健康检查……"
for _ in $(seq 1 40); do
  if curl -fsS "https://$(grep '^AHC_DOMAIN=' .env | cut -d= -f2)/api/v1/health" >/dev/null 2>&1; then echo "恢复完成，服务正常。"; exit 0; fi
  sleep 3
done
echo "服务没有在 2 分钟内恢复健康，请看日志：docker compose -f docker-compose.prod.yml logs --tail 100 backend" >&2
exit 1
