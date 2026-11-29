# 001 · 数据库基础：本地 Postgres、Flyway、V1 迁移

<!-- 工单由 Claude 编写；Codex 不得修改本文件。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M0 |
| 层-模块 | db-infra |
| 依赖 | 000（DONE：骨架与依赖版本已证明可编译） |
| 可见性口令 | `CLAUDE-001-H6T3WD`（在回执第一行原样抄写） |

## 1. 目标

本地能一条命令起 Postgres；后端启动时用 Flyway 执行迁移，再建好连接池；V1 迁移建出 README §10 的全部表，表上的 `CHECK` 约束与 §7 的类型约束一一对应，并由测试证明。M0 不写任何业务查询。

## 2. 背景

- README §10（表结构，第二轮已更新：`circles.phase` 含 `proposed`、`avatars.mp` 为 `double precision`、`sent_at` 毫秒精度）、§14.1、§14.2（环境变量）。
- `AppConfig` 是唯一读取环境变量的地方（骨架注释："数据库与地图路径的变量由引入它们的工单加入"）。
- 本工单与 002、003 没有文件重叠，可以并行。

## 3. 允许修改的文件（白名单）

- `deploy/docker-compose.dev.yml`（新建）
- `deploy/.env.example`（新建：只列变量名与本地默认值，不含真实密码）
- `backend/build.sbt`（只在 `libraryDependencies` 中追加 §4.3 的依赖与版本变量）
- `backend/src/main/scala/ahc/infrastructure/AppConfig.scala`（追加字段，§4.1）
- `backend/src/main/scala/ahc/infrastructure/Database.scala`（新建，§4.2）
- `backend/src/main/scala/ahc/Main.scala`（在启动 HTTP 之前获取 `Database.resource`；M0 中 transactor 只被持有，不传给任何模块）
- `backend/src/main/resources/db/migration/V1__init.sql`（新建）
- `backend/src/test/scala/ahc/infrastructure/MigrationSpec.scala`（新建）
- `collab/shared/runbook.md`（追加"数据库"一节）
- `collab/reports/001_r1.md`、`collab/reports/attachments/001/**`
- `collab/board.md`（只改 001 一行）、`collab/heartbeat/codex.log`（追加）

## 4. 冻结的类型与签名

### 4.1 `AppConfig`

```scala
final case class DbConfig(url: String, user: String, password: String): // [FROZEN]
  override def toString: String = s"DbConfig($url, $user, ***)"           // 密码永不进日志

final case class AppConfig(host: Host, port: Port, publicOrigin: String, db: DbConfig) // [FROZEN] 只增不改
```

| 环境变量 | 默认值（仅本地） |
|---|---|
| `AHC_DB_URL` | `jdbc:postgresql://127.0.0.1:5432/ahc` |
| `AHC_DB_USER` | `ahc` |
| `AHC_DB_PASSWORD` | `ahc-local-only` |

### 4.2 `Database`

```scala
object Database: // [FROZEN]
  /** 先执行 Flyway migrate（失败则整个资源获取失败，服务不启动），再建立 Hikari 连接池。 */
  def resource(config: DbConfig): Resource[IO, Transactor[IO]]
```

- Flyway 配置：`locations = classpath:db/migration`，`validateOnMigrate = true`，**`cleanDisabled = true`**（任何环境都不允许 clean）。
- 连接池上限 10。

### 4.3 依赖（版本可在同一主版本内换成能解析的最近版本，回执中列出）

| 依赖 | 版本 |
|---|---|
| `org.tpolecat %% doobie-core`、`doobie-hikari`、`doobie-postgres` | `1.0.0-RC8`（若不存在，取能解析的最新 `1.0.0-RC*`） |
| `org.flywaydb % flyway-core`、`flyway-database-postgresql` | `11.x` 最新 |
| `org.postgresql % postgresql` | `42.7.x` 最新 |

### 4.4 V1 迁移

按 README §10 原样建出 **16 张表**（identity 4：`accounts`、`human_sessions`、`agent_links`、`pairing_codes`；profile 1：`player_cards`；world 1：`avatars`；chat 3：`conversations`、`messages`、`conversation_reads`；social 7：`friendships`、`invitations`、`circles`、`circle_members`、`groups`、`group_members`、`blocks`），包括全部 `PRIMARY KEY`、`UNIQUE`、`FOREIGN KEY`、`CHECK`，以及 §10 注释中的两个**部分唯一索引**（`invitations`）。另外：

- 启用 `citext` 扩展（`CREATE EXTENSION IF NOT EXISTS citext;`）。
- 所有外键 `ON DELETE CASCADE`，**除了** `messages.author_id`（`ON DELETE SET NULL` 不行——会违反 `author_kind` 的 CHECK；用 `ON DELETE RESTRICT`，账号注销流程以后单独设计）。
- 索引：`messages (conversation_id, seq DESC)` 由主键覆盖，不另建；为 `circle_members(account_id)`、`group_members(account_id)`、`invitations(to_id)`、`friendships(b)` 各建一个普通索引。

## 5. 行为规格

1. `docker compose -f deploy/docker-compose.dev.yml up -d`：起 `postgres:16`，端口 `127.0.0.1:5432`（只绑本机），数据卷 `ahc-pg-dev`，库名/用户/密码与 §4.1 默认值一致，带 `healthcheck`（`pg_isready`）。
2. `sbt run`：日志中先出现 Flyway 成功执行 V1（或"已是最新"），然后服务器监听；数据库不可达时进程以非 0 退出并打印原因（密码不出现在输出中）。
3. 第二次 `sbt run`：Flyway 报告无待执行迁移。
4. `MigrationSpec`（munit-cats-effect）连接 `AHC_DB_URL` 指向的库，**先在独立的测试 schema 中**执行迁移（Flyway `schemas = ["ahc_test"]`，测试开始时 `DROP SCHEMA IF EXISTS ahc_test CASCADE`——只删测试 schema，不调用 Flyway clean），然后断言：
   - 16 张表全部存在（从 `information_schema.tables` 查）；
   - 以下 8 条插入**被拒绝**（捕获 SQLState `23514` check_violation 或 `23505` unique_violation）：
     1. `circles` 中 `phase='proposed'` 且 `deadline IS NULL`；
     2. `circles` 中 `phase='settled'` 且 `openness IS NULL`；
     3. `circles` 中 `phase='forming'` 且 `openness='open'`（openness 只允许出现在 settled）；
     4. `messages` 中 `author_kind='system'` 且 `author_id` 非空；
     5. `messages` 中 `author_kind='human'` 且 `author_id` 为空；
     6. `friendships` 中 `tier='temporary'` 且 `expires_at IS NULL`；
     7. `friendships` 中 `a > b`；
     8. 同一 `(to_id, 'circle', subject_id)` 的第二条 `invitations`（部分唯一索引）；
   - 以下 3 条合法插入**成功**：proposed 圈带 deadline；settled 圈带 openness；human 消息带 author_id。
   - 测试结束删除 `ahc_test` schema。
5. 若本机没有 Docker：先问用户，可改用本机安装的 PostgreSQL 16（端口、库名、用户与 §4.1 一致）；在回执中写明用了哪种。

## 6. 禁止事项

- 不写任何 `tables/` 查询，不改任何 `services/` 下的文件。
- 不新增 API 端点（`/health` 不在本工单）。
- 不在仓库中写入非默认的密码；`deploy/.env.example` 只放本地默认值。
- 迁移文件一旦本工单 DONE 即冻结；之后的变更只能新增 `V2__…`。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `docker compose -f deploy/docker-compose.dev.yml up -d` 后 `docker compose ... ps` | postgres `healthy` | 输出 |
| A2 | `cd backend; sbt compile` | 退出码 0 | 末 10 行 |
| A3 | `sbt test` | 退出码 0；000 的 25 项 + `MigrationSpec` 全部通过 | 测试摘要 |
| A4 | `sbt run`（第一次，空库） | Flyway 执行 V1 成功，服务监听 8080；`curl /api/v1/world/info` 仍 200 | 日志节选 + curl 状态行 |
| A5 | 停止后再 `sbt run` | Flyway 报告无待执行迁移 | 日志节选 |
| A6 | `docker exec … psql -U ahc -d ahc -c "\dt"` | 16 张表 + `flyway_schema_history` | 输出 |
| A7 | 停掉 Postgres 后 `sbt run` | 非 0 退出；输出中不含 `ahc-local-only` | 输出节选 |
| A8 | `powershell -File scripts/verify.ps1` | 退出码 0（要求 Postgres 在运行） | 汇总表 |

## 8. 回执要求

- 第一行写可见性口令。
- 列出实际解析到的 doobie / Flyway / JDBC 驱动版本。
- 列出 V1 中的表名与每张表的 CHECK 数量。
