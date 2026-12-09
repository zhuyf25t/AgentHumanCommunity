#!/usr/bin/env bash
# 最小管理工具（M6.3）。在服务器 /srv/ahc 下运行，例如：
#   bash admin.sh invite new --uses 20 --days 14 --note 第一批同学
#   bash admin.sh invite list
#   bash admin.sh reports            # 最近 30 天未处理的举报
#   bash admin.sh reports done 1a2b3c4d
#   bash admin.sh mute some_handle 24 刷屏
#   bash admin.sh test-accounts --purge
# 在正在运行的 backend 容器里执行 ahc.Admin，用的是同一套数据库环境变量；不开端口、没有网页。
set -euo pipefail
cd "$(dirname "$0")"
exec docker exec ahc-backend-1 java -XX:MaxRAMPercentage=20 -cp /app/ahc.jar ahc.Admin "$@"