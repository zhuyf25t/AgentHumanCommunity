ARG AHC_JRE_SHA256
FROM eclipse-temurin:21-jre-jammy@sha256:${AHC_JRE_SHA256}
WORKDIR /app
RUN groupadd --gid 10001 ahc && useradd --uid 10001 --gid 10001 --home-dir /tmp --no-create-home --shell /usr/sbin/nologin ahc
COPY --chmod=0444 ahc-lan.jar /app/ahc.jar
USER 10001:10001
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+ExitOnOutOfMemoryError -Dfile.encoding=UTF-8"
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["/bin/bash","-ec","exec 3<>/dev/tcp/127.0.0.1/8080; printf 'GET /api/v1/health HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3; read -r protocol status rest <&3; test \"$status\" = 200"]
ENTRYPOINT ["java", "-cp", "/app/ahc.jar", "services.system.Main"]
