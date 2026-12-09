#!/usr/bin/env bash
# 在服务器上从 GitHub 构建发布包（M6 开服时加入）。在服务器 /srv/ahc 下运行：
#   bash build-on-server.sh <标签或分支>      例如：bash build-on-server.sh m6
# 然后按最后一行提示运行 bash deploy.sh <提交号>。
#
# 为什么在服务器上构建：jar 约 250 MB（局域网包内置了各平台的 Postgres），从开发机 scp 到香港
# 实测只有约 20 KB/s；服务器从 GitHub / Maven / npm 下载很快，构建约 4 分钟。
# 步骤与 scripts/lan/build.ps1 相同（node 容器跑 vite build，JDK 容器跑 sbt assembly），
# 不在主机上装 Node / sbt；依赖缓存在 /srv/ahc/.buildcache。构建期间内存占用约 2 GB。
set -euo pipefail
# 整个脚本放进一个 { } 块：bash 先读完再执行。脚本最后会把新版的自己复制过来，
# 不包起来的话 bash 接着按旧的位置读新文件，报 unexpected EOF（2026-12-09 发布 m6.3 时遇到）。
{
cd "$(dirname "$0")"
REF="${1:?用法：bash build-on-server.sh <标签或分支>}"
REPO="${AHC_REPO_URL:-https://github.com/zhuyf25t/AgentHumanCommunity.git}"
SRC="$PWD/.src"
CACHE="$PWD/.buildcache"
U="$(id -u):$(id -g)"
mkdir -p "$CACHE/home"

echo "== 取源码 $REF"
rm -rf "$SRC"
git clone -q --depth 1 --branch "$REF" "$REPO" "$SRC"
TAG="$(git -C "$SRC" rev-parse --short=12 HEAD)"
echo "   提交 $(git -C "$SRC" rev-parse HEAD)"

echo "== 前端"
docker run --rm -u "$U" -e HOME=/cache/home -e npm_config_cache=/cache/npm \
  -e VITE_AHC_SKILL_URL=/skill/SKILL.md \
  -v "$SRC":/src -v "$CACHE":/cache -w /src/frontend node:22-bookworm-slim \
  sh -c 'npm ci --no-audit --no-fund && npm run build'
test -f "$SRC/frontend/dist/index.html"

echo "== 后端"
if [[ ! -x "$CACHE/sbt/bin/sbt" ]]; then
  curl -fsSL https://github.com/sbt/sbt/releases/download/v1.10.7/sbt-1.10.7.tgz | tar -xz -C "$CACHE"
fi
docker run --rm -u "$U" -e HOME=/cache/home -e SBT_OPTS="-Xmx1600m -Xss4m" \
  -v "$SRC":/src -v "$CACHE":/cache -w /src/backend eclipse-temurin:21-jdk-jammy \
  /cache/sbt/bin/sbt -Dsbt.global.base=/cache/home/.sbt -Dsbt.ivy.home=/cache/home/.ivy2 \
    -Dsbt.boot.directory=/cache/home/.sbt/boot -Dsbt.coursier.home=/cache/home/coursier \
    -batch assembly

echo "== 放进 releases/$TAG，并更新部署文件"
mkdir -p "releases/$TAG"
cp "$SRC"/backend/target/scala-*/ahc-lan.jar "releases/$TAG/ahc-lan.jar"
for f in docker-compose.prod.yml Caddyfile backend.Dockerfile .env.prod.example \
         deploy.sh backup.sh restore.sh admin.sh server-bootstrap.sh build-on-server.sh RUNBOOK.md; do
  [[ -f "$SRC/deploy/$f" ]] && cp "$SRC/deploy/$f" .
done
sed -i 's/\r$//' ./*.sh
echo
echo "构建完成。发布：bash deploy.sh $TAG"
exit 0
}
