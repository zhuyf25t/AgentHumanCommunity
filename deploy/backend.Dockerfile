# 生产镜像（M6 W1）。产物与局域网包是同一个 ahc-lan.jar：前端页面、Skill 文件、地图都打在里面。
# jar 在开发机上用 scripts/lan/build 构建，再由 deploy/deploy.sh 传到服务器的 releases/<提交号>/ 里；
# 服务器上不装 sbt / Node（2 核 4 GB 的机器编译 Scala 容易内存不够）。
#
#   docker build -f backend.Dockerfile -t ahc-backend:<提交号> releases/<提交号>

FROM eclipse-temurin:21-jre-jammy

RUN groupadd --system --gid 10001 ahc \
 && useradd --system --uid 10001 --gid ahc --home-dir /app --shell /usr/sbin/nologin ahc \
 && mkdir -p /app && chown ahc:ahc /app

WORKDIR /app
COPY --chown=ahc:ahc ahc-lan.jar /app/ahc.jar

USER ahc

# 容器限 1.5 GB 内存（docker-compose.prod.yml），堆最多用其中 65%；内存耗尽直接退出，由 Docker 重启。
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+ExitOnOutOfMemoryError -Dfile.encoding=UTF-8"

EXPOSE 8080

# 镜像里没有 curl：用 bash 的 /dev/tcp 发一个最小的 HTTP 请求，只看状态行是不是 200。
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=4 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /api/v1/health HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q ' 200'"]

# ahc.Main 读环境变量（README §14.2）；LanMain 只给局域网包用。
ENTRYPOINT ["java", "-cp", "/app/ahc.jar", "ahc.Main"]
