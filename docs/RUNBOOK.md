# TP 维护手册

适用范围为单机、单世界、单后端的 Linux 主机。日常操作使用已获授权的专用维护账号。准备、发布、回滚、恢复演练均只针对独立的 TP 环境。生产变更前在预发布环境跑通同一操作，记录授权人、目标主机、时间、版本、结果和停止原因。下面命令从相应版本目录执行。

## 操作速查

| 目标 | 命令 | 完成依据 |
| --- | --- | --- |
| 查看状态 | `bash deploy/release.sh status` | 核对当前及前一成功版本、阶段、入口、探测结果和最近一次完整备份时间 |
| 首次安装或升级 | `bash deploy/release.sh apply` | 在候选版本目录执行，结束时阶段为 `ready` |
| 主动回滚应用 | `bash deploy/release.sh rollback` | 在当前版本目录执行，复检上一成功版本及反向兼容性 |
| 备份 | `bash deploy/backup.sh daily` | 在当前版本目录执行，所有约定副本都通过验证 |
| 恢复演练 | `bash deploy/restore.sh verify "$DUMP_ID" "$TARGET_DB"` | 只在演练机执行，输出恢复点、耗时、业务数据与资源校验结果 |

```text
/srv/ahc-tp/
  releases/          以完整提交号命名的只读版本目录
  assets/            当前控制记录和独立槽 a、b
  config/            服务器参数、管理口令、可信摘要和兼容性审批
  state/             operation.lock、版本记录、阶段日志和备份状态
  gate/              入口开放标记 open
  backups/           转储、恢复依据和摘要
```

只开放代理的 TCP 80、443 和 UDP 443。管理通道限制来源并使用密钥登录。维护机需要本机 Docker Engine、Compose v2、Bash、Python 3.11 或更新版本。运维入口固定使用本地 Docker Unix 套接字，需具备管理容器和设置 UID 10001 文件所有者的权限。Docker 管理权限等同高权限，禁止交给客户端。异地复制使用 OpenSSH 9 或更新版本及独立受限账号。构建机使用 Node.js 24、JDK 21、项目锁定的 sbt 与预装的浏览器测试环境。

**停止条件**包括任一摘要、主机、集群、账号或目录不符，存储不足，数据库或资源仍有未决维护，审批缺失，已有操作持锁。出现不明退出先查看 `state/phase.json`，核实入口、容器、数据库和备份状态。不要清空卷、覆盖数据、删除锁或并行启动第二个世界。

## 构建与接收版本

1. 在审查后的干净 Git 仓库运行 `node scripts/release.mjs`。脚本从提交快照运行包含负载测试的验证，构建 Skill、校区包和 JAR。输出为 `release/完整提交号/`。相同目录已存在时停止。脚本不向服务器上传文件。
2. 对外提供试玩包前，单独传递 `ahc-lan.zip` 的 SHA-256。部署时把整个版本目录交给授权主机。服务器 JAR 与 ZIP 中的 JAR 字节一致。保留构建记录、完整提交号和 `SHA256SUMS` 自身的 SHA-256，使用与文件传输独立的可信渠道传递摘要。
3. 在执行上传的任何脚本前，核对目录位于 `releases/` 的直接下级，检查 `COMMIT`、文件和目录权限，无符号链接、硬链接、额外文件和路径回跳。先比对可信的 `sha256sum SHA256SUMS`，再检查清单内仅有相对路径，运行 `sha256sum --check --strict SHA256SUMS`。应仅有 `COMMIT`、`LICENSE`、两份应用成品、`deploy/` 下的生产文件、`docs/RUNBOOK.md`、`default-assets/` 和校验清单。
4. 将独立取得的 64 位小写摘要单独写入 `config/trusted/完整提交号.sha256`，文件不带路径或其他文字。保留已核验的当前与上一成功版本、镜像、运行参数和资产重建源稿。

## 首次部署

### 服务器准备

在专用文件系统预建上述目录。`config`、`config/trusted`、`config/compatibility`、`state`、`backups` 归维护账号所有，目录权限 0700，文件权限 0600。`assets` 为空目录，归 10001:10001 所有，权限 0700。`gate` 允许代理只读，初始无 `open`。部署脚本不会读取项目里的 `.env`。

预先按审批摘要在主机准备 `caddy:2-alpine`、`postgres:16-alpine` 与 `eclipse-temurin:21-jre-jammy`。Caddy 版本须支持 `log_append`。把每个镜像对应的 64 位小写 SHA-256 摘要记入本版本配置。生产禁止依赖可变标签自动拉取。检查域名和证书签发条件，首次申请与续期需要代理能够访问证书服务。

在目标机创建独立的 `config/pg_admin` 口令文件，仅映射给 PostgreSQL。专用维护环境为首次引导设置 `AHC_DOMAIN`、`AHC_CADDY_SHA256`、`AHC_POSTGRES_SHA256`、`AHC_IMAGE_TAG` 和 `AHC_DB_PASSWORD`。最后两项分别使用完整提交号和应用角色的独立口令。由授权凭据管理工具向当前会话提供，不把口令写入命令历史或工作树。

```bash
docker compose --env-file /dev/null -f deploy/compose.yaml config --quiet
docker compose --env-file /dev/null -f deploy/compose.yaml up --pull never -d --wait postgres
docker compose --env-file /dev/null -f deploy/compose.yaml exec -it --user postgres postgres psql -X -U postgres -d postgres
```

上述命令仅在确认项目名 `ahc_tp_prod`、专用空卷和数据库身份后执行。内网 PostgreSQL 容器保留本机 Unix 套接字维护方式。使用受控交互终端先核对集群标识和现有库。只有首次建立全新数据库时执行以下语句，`\password` 交互输入给应用准备的口令。

```sql
SELECT system_identifier FROM pg_control_system();
\l
CREATE ROLE ahc_tp LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
\password ahc_tp
CREATE DATABASE ahc_tp;
\connect ahc_tp
CREATE EXTENSION citext WITH SCHEMA public;
GRANT CONNECT ON DATABASE ahc_tp TO ahc_tp;
GRANT USAGE, CREATE ON SCHEMA public TO ahc_tp;
```

遇到同名库、同名角色或陌生业务表时停止并调查。Flyway 由服务端执行，新库顺序应用 V1、V2、V3，最终保留 24 张业务表，另有 Flyway 历史表。不要提前执行基线、引入旧账号或存档，也不要改写已发布的 V1 或 V2。

V2 移除名片的学院与校园身份两列，以及注册邀请码、皮肤授权和小地图隐身三张表。全新数据库没有归档表。若已有 V1 数据，先用原版本备份，在隔离环境验证恢复。升级只在有旧值时留下 `retired_v1`，包含退出使用的字段和旧记录，仍须按私有数据保护，应用不会查询。V2 提交后旧程序不再适用，退回应使用变更前的备份和匹配的资源包。

V3 取消圈邀请、到场记录、开放开关和暂停计时，保留原成员、会话及群邀请。此前因关区暂停的圈会消散。其余未固定的圈按成员数转换，满三人固定，人数不足沿用原截止时间。原有固定圈仍固定。旧设置移除预算与注入策略，原先仅对好友圈邀请生效的自动接受选项收紧为不自动接受。若有退役的圈、邀请或回执数据，会额外留下 `retired_v2`，同样按私有数据保护。两个归档表均不计入业务表数。

首次运行使用空库即可。已有数据升级前，用对应旧版本备份并在隔离副本验证。新旧问卷、聊天事件和圈子协议不同，网页、后端及 Agent 工具需一同更新。恢复旧版时使用升级前的备份及配套程序、资源。

### 每版本配置

在 `config/完整提交号.json` 写入一个 UTF-8 JSON 对象。配置摘要记入版本状态，变更后需要重新审批。

| 键 | 类型及要求 |
| --- | --- |
| `domain` | 受控的完整小写域名，不含协议、端口和路径 |
| `password` | 仅供应用角色 `ahc_tp` 使用的口令 |
| `cluster` | 已核对的 `system_identifier` 十进制字符串 |
| `caddy`、`postgres`、`jre` | 各镜像的审批摘要，省略 `sha256:` 前缀 |
| `rate` | 可选正整数，未认证请求每分钟上限，默认 30 |
| `offsite` | 可选的受限 SSH 目标，格式为 `user@host:/absolute/directory`。预设私钥和可信主机指纹，无交互执行，并能读回自己写入的副本 |

首发前核对 `default-assets/staging/manifest.json` 与 `ready.json`，独立版本包经校验后才会写入空资源根。执行 `apply`。服务端验证候选并写入 `active.json`，只有服务端可以更改此记录。生产模式必须加载外置资源。程序升级和回滚均保留外置资源、现行片区开关与校区。

## 升级、探测和回滚

维护窗口开始前，确认没有未完成的清场或资源提交。请从随当前数据库生成的最近一次备份元数据取得 `history` 和 `active.release`，在预发布环境确认 Flyway 历史、账号、消息、存档、资源与新程序可兼容。检查保留两版程序和完整备份所需的可用空间。

每个方向的批准独立留存在 `config/compatibility/原提交号-目标提交号.json`，含六个字段。`from` 和 `to` 为完整提交号，`history` 为当前 Flyway 历史摘要，`release` 为实际生效的完整资源号，`readable` 和 `writesCompatible` 必须经过审核才能设为 `true`。反向批准还须确认新版写出的持久数据能被旧程序安全读取。结构变更、凭据轮换、域名或数据库切换应另行审批和演练。

1. 在候选目录执行 `bash deploy/release.sh apply`。脚本在独占锁内复核文件、镜像、Compose、Caddy、数据库与资源，关闭入口，等旧进程完成存档。更新前按原配置制作保护备份。
2. 唯一的候选实例必须在 180 秒内完成启动探测。检查容器状态、内网健康、网页、四份工具文件、索引与世界版本、各类公开资源样本以及外层 HTTPS 健康。开放入口后再核对首页、静态脚本、索引和 `/ws?view=home`。无会话探针要求 401。有专用监测账号时，将短期会话值以权限 0600 写到 `config/ws_session`，探针要求 101 和正确的握手摘要。监测身份不得兼任管理账号。
3. 正式开放前在预发布使用真实浏览器完成注册、双人付费入场、搭话、私聊和断线重连。首发未配置监测账号时，务必另做已登录连接验证。观察 429、503、重连频率与停机存档错误。记录阶段与脱敏结果，禁止记录 Cookie、授权头、查询串、配对码、完整邀请链接或聊天内容。
4. 失败时先关闭入口，确认候选停止。仅当已批准反向兼容、数据库历史和实际资源仍一致时，才尝试恢复旧版本。若保护备份先失败且候选尚未启动，复查原实例。即使恢复成功，发布命令也以非零退出。首次失败或不确定时维持关闭。手动 `rollback` 走同样的预检、停写、备份和试运行流程。
5. 如果阶段停在 `failure-closed`、`recovery-failed` 或中间步骤，先保全日志和状态文件，对照 `state/versions.json`、实际镜像、数据库、`active.json` 和入口标记逐项调查。禁止直接改阶段标记继续发布。由授权人员复核并恢复已知一致的状态记录，再安排下一次切换。

## 资源与管理

所有维护操作共用 `/srv/ahc-tp/state/operation.lock`。从已审查工具目录运行 `node scripts/assets/packAssets.mjs --campus thu --root "$STAGE"`，然后运行 `node scripts/assets/checkAssets.mjs --root "$STAGE"`。离线包只含 `staging` 与 `ready.json`。保留源稿、构建提交号和摘要，供恢复时重新构建。禁止手填发行号或未校验直接替换生效目录。

仅维护人员可在实际运行容器内用同一个服务账号执行管理命令。先用 `docker ps` 核对唯一容器、项目名和当前镜像，将该实例 ID 置于 `BACKEND_ID`。敏感命令只能在有真实 TTY 的受控终端交互执行。

```bash
docker exec -it --user 10001:10001 "$BACKEND_ID" java -cp /app/ahc.jar services.system.Admin reports
docker exec -it --user 10001:10001 "$BACKEND_ID" java -cp /app/ahc.jar services.system.Admin assets reload
```

`reports` 与 `reports --all` 每条输出三行。标题列出举报编号、时间、被举报账号和状态。第二行只显示服务端保存的公屏原文，账号举报显示“无（账号举报）”。第三行是举报人的陈述，不能当作经过核实的原文。双引号、反斜线、换行和终端控制字符使用转义显示。两条记录间有空行。检查证据后再决定是否处理。`reports done` 只更新处理状态。

举报按提交时间倒序列出，`reports` 显示最新 200 条待处理记录，`reports --all` 显示最新 200 条记录并包含已处理项。旧举报仍可用完整编号处理。系统不按时间自动清除举报及其原文。活动结束后，按实际需要处置数据库及其备份，限制存档访问。公屏的 30 分钟窗口和每人 24 小时举报限额独立计算。

命令对应的后端消息见[管理员命令对照](精简说明.md#从管理员命令追到执行者)。输入命令时无需加 `ByAdmin`。

管理参数包括 `reports`、`reports done PREFIX`、`mute HANDLE HOURS`、`unmute HANDLE`、`ban HANDLE DAYS`、`unban HANDLE`、`revoke-agent HANDLE` 以及 `zone close ZONE`、`zone open ZONE`。凭据轮换时先验证新凭据再撤销旧权限。注册无需邀请码，配对码仍用于授权 Agent。生效角色目录中的所有皮肤都可选。发布时使用本版的角色清单，旧清单的 `access` 字段已移除。

在运维机用 `flock -n /srv/ahc-tp/state/operation.lock bash` 取得独占维护会话。在其内对涉及门、格网或规则变化的已有片区逐一执行 `zone close ZONE` 并确认 `Closed`。纯美术变更或新增独立片区无需清场。用有权限写资源根的 UID 10001 在已审核工具目录执行下列命令。确保该账号只能访问所需的工具和候选目录。

```bash
node scripts/assets/packAssets.mjs --install "$STAGE" --root /srv/ahc-tp/assets --activate
```

检查 `assets reload` 的返回值。核对 `/assets/current.json` 和 `/api/v1/world/info` 指向同一发行号，检查各类图层，确认 `active.json` 内 `pending` 已空，再逐区执行 `zone open ZONE` 并确认 `Open`。结束独占会话释放锁。损坏包或异校包被拒时保留原包，修正后重新提交。维护期间不直接改开关、私人清单或暂停点。

## 每日备份和隔离恢复

每天从当前版本目录执行 `bash deploy/backup.sh daily`。发布保护点使用 `before-release`，单独切换数据源前使用 `before-switch`。每份备份包括 PostgreSQL 16 自定义格式转储、同名 JSON 和摘要清单。独立保存脚本输出的清单摘要。元数据含源集群、应用和资源版本、当前控制记录、源清单摘要与恢复点。图像和地图由已审核的源稿重建。

检查 `state/backup.json` 中本地和异地结果，`state/last-backup.json` 只在承诺的副本均校验成功后更新。配置异地复制时使用加密传输并读回校验。任一失败均需告警和调查。按 14 天的保留目标另行审批轮换，脚本不自动清理。最近可恢复副本、发布前保护点和调查中的记录单独保护。每月实做一次恢复，记录恢复点、恢复耗时和核验结果。

1. 在无生产网络或生产卷的隔离主机使用 `/srv/ahc-tp-rehearsal`，预建相同结构、权限和信任目录。导入已复核的对应版本、相同后端镜像和三份备份文件。将备份清单的可信摘要单独放到 `config/trusted/$DUMP_ID.sha256`。`DUMP_ID` 使用备份文件去掉扩展名后的完整名称。
2. 在独立的内部 Docker 网络 `ahc_tp_restore` 中只运行一个名为 `ahc-tp-restore-pg` 的 PostgreSQL 16 容器，无宿主机端口。使用新集群、新的非超级用户角色 `ahc_tp` 及新密码。先创建以 `ahc_tp_rehearsal_` 开头的专用空库，安装 `citext`，授予 public 建表权限。将新集群标识字符串和该角色密码分别放入 `config/rehearsal.json` 的 `cluster` 和 `password`。
3. 从对应源稿在隔离环境重新生成同一校区包。将校验通过的 `staging` 内容放入演练根下 `assets/` 内元数据指定的槽。仅在这个新建的演练根，根据备份的 `active` 对象恢复 `assets/active.json`，确保 UID 10001 可使用。不能重建相同清单、维护开关和发行号时停止。
4. 从演练机匹配的版本目录执行 `bash deploy/restore.sh verify "$DUMP_ID" "$TARGET_DB"`。验证来源、摘要、集群隔离、空库、受限角色、归档目录和版本后，单事务恢复。检查 Flyway、会话、名片、消息以及圈对应的区域。V3 有 24 张业务表，活动圈所在区域必须开放。演练旧备份时按归档时的版本核对表和程序，再启动无外部端口的短期实例检查健康和资源。重启不会恢复在线角色位置。演练流程不修改生产连接目标。
5. 真正切换数据源需要额外授权。先列明备份后新增写入、预计损失和可接受恢复点。停写并保护当前源库，复查新库后执行获批的切换计划。保留原库与所有故障证据。
