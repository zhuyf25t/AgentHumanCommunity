#!/usr/bin/env bash
# 数据库备份（M6 W3）。在 /srv/ahc 下运行：  bash backup.sh [标签]
# - pg_dump -Fc 导出到 /srv/ahc/backups/ahc-<时间>[-标签].dump，本地保留 14 天
# - .env 里填了 AHC_BACKUP_S3_* 时，再上传到对象存储（腾讯云 COS 等 S3 兼容存储），远端也只留 14 天
# - 结果写到 backups/last-status（ok / fail + 时间 + 文件名），RUNBOOK 的巡检会看它
# 每天定时：crontab -e 加一行（RUNBOOK「首次开服」第 6 步会教）：
#   17 4 * * * cd /srv/ahc && bash backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
# compose 文件要求 AHC_IMAGE_TAG（定时任务里没有），用正在运行的版本号。
export AHC_IMAGE_TAG="${AHC_IMAGE_TAG:-$(cat current-tag 2>/dev/null || echo none)}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LABEL="${1:-}"
FILE="backups/ahc-${STAMP}${LABEL:+-$LABEL}.dump"
STATUS=backups/last-status
mkdir -p backups

fail() { echo "fail $(date -u +%FT%TZ) $FILE $*" > "$STATUS"; echo "备份失败：$*" >&2; exit 1; }

docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U ahc -d ahc -Fc > "$FILE.part" \
  || fail "pg_dump 出错"
[[ -s "$FILE.part" ]] || fail "导出文件为空"
mv "$FILE.part" "$FILE"
chmod 600 "$FILE"
echo "已导出 $FILE（$(du -h "$FILE" | cut -f1)）"

if [[ -n "${AHC_BACKUP_S3_BUCKET:-}" ]]; then
  rclone() {
    docker run --rm -v "$PWD/backups:/data" \
      -e RCLONE_CONFIG_REMOTE_TYPE=s3 -e RCLONE_CONFIG_REMOTE_PROVIDER=TencentCOS \
      -e RCLONE_CONFIG_REMOTE_ENDPOINT="$AHC_BACKUP_S3_ENDPOINT" \
      -e RCLONE_CONFIG_REMOTE_ACCESS_KEY_ID="$AHC_BACKUP_S3_ACCESS_KEY_ID" \
      -e RCLONE_CONFIG_REMOTE_SECRET_ACCESS_KEY="$AHC_BACKUP_S3_SECRET_ACCESS_KEY" \
      rclone/rclone:1.68 "$@"
  }
  rclone copy "/data/$(basename "$FILE")" "remote:$AHC_BACKUP_S3_BUCKET/db/" || fail "上传对象存储失败"
  rclone delete --min-age 14d "remote:$AHC_BACKUP_S3_BUCKET/db/" || echo "警告：清理远端旧备份失败（不影响本次备份）"
  echo "已上传到对象存储 $AHC_BACKUP_S3_BUCKET/db/"
fi

find backups -name 'ahc-*.dump' -mtime +14 -delete
echo "ok $(date -u +%FT%TZ) $FILE" > "$STATUS"
