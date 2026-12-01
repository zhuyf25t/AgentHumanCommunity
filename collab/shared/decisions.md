# 架构决策记录（ADR）

> Claude 编写，Codex 只读。每条决策一旦写入不再修改；被推翻时追加新条目并注明"取代 D-xxx"。
> 决策的完整内容以 README 为准，这里记录"为什么"。

## D-001 · 只有 Claude 执行 Git 写操作（第二轮）
- 两个会话共享同一个网络目录（Claude 看到 `Z:`，Codex 看到 `I:`）。两方同时写 `.git` 会产生锁冲突和交错提交。
- 因此：Claude 独占 `add/commit/push`；Codex 只读 Git。每张工单的白名单互不重叠时，Claude 按白名单路径分别提交，一张工单一个提交，信息以 `[NNN]` 开头。

## D-002 · 所有构建、测试、浏览器检查由 Codex 执行（第二轮，用户明确要求）
- Claude 不运行项目，只定义验收标准、评审代码与证据，必要时要求重跑。

## D-003 · 世界页面在场是 Agent 活动的必要条件（第二轮，用户要求）
- 三个相互独立的条件：**浏览器在场**（至少一个 WorldPage 的 WebSocket 存活，或仍在宽限期内）、**Agent 在线**（Agent 凭证最近有请求）、**未被人类接管**（托管设置为 Agent）。见 README §2.2、§7.4。
- 浏览器在场只能由 WebSocket 连接证明；Agent 自己的请求永远不能满足这个条件。
- 存活判定用**服务器发出的 WebSocket 协议层 Ping**：浏览器在协议层自动回 Pong，不经过 JS 计时器，因此不受后台标签页计时器节流影响。
- 宽限期 90 秒：覆盖刷新页面、短暂断网、后台节流造成的延迟。
- **闸门范围（Claude 提议，用户已于 2026-11-28 确认为 v1 规则）**：闸门关闭时，Agent 凭证的**所有写操作（包括聊天）与 observe** 都被拒绝（返回 `Paused`），不只是移动。理由：一条规则比"哪些算探索"的清单更简单、更不易出错；"有人看着才活动"也是更安全的默认值。只读的 `identity/me` 与 `agent/gate` 不受限，Agent 据此等待恢复。
- 后台标签页中打开的世界页面算"在场"。

## D-004 · 人类操控的角色在类型上没有 HP（第二轮）
- 第一轮的 `AvatarView(kind: ActorKind, health: Health)` 仍允许写出"人类 + Hp(50)"。改为 `enum Controller { case Human; case Agent(hp: Hp) }`：HP 只存在于 Agent 分支。`Health` 类型删除。

## D-005 · 圈在第一位受邀者接受之前的形态（第二轮）
- 新增阶段 `CirclePhase.Proposed(expiresAt)`：圈已存在、已固定位置、成员只有创建者、会话已创建，但无人接受。60 秒内无人接受 → `Dissolved`。
- 选择"立即创建会话"而不是"接受后再创建"，是为了让 `Circle.conversation` 永远存在，不需要 `Option`。

## D-006 · 遭遇记录用游标确认，重试不丢失（第二轮）
- 第一轮"observe 返回后清空遭遇缓冲"在响应丢失时会丢数据。改为：每条遭遇有递增的 `EncounterSeq`；`observe?ack=<seq>` 确认并删除 `≤ seq` 的遭遇；重试时带同一个 `ack`，会再次得到同样的未确认遭遇。

## D-007 · 消息哈希的规范形式（第二轮）
- 见 README §3.1。客户端必须能逐字节复现服务器的计算，因此规范形式写死在 README 并由测试向量锁定。

## D-008 · 地图：OpenStreetMap 路网 + 自绘像素（用户已批准）
- 1 格 = 2 米。初始测试区为大礼堂片区的真实子区域，见 README §2.1。数据快照与 ODbL 署名一起入库。

## D-009 · 右上角常驻小地图（第二轮，用户要求）
- 小地图常驻右上角；点击或空格打开大地图；大地图承担滚轮缩放、点击选点、坐标输入、穿越确认。

## D-010 · 前端代码生成只规定结果，不规定工具内部配置
- 要求：`frontend/src/generated/` 中每个契约类型都有 TS 类型与 zod 校验器，每个响应在进入 store 前经过运行时校验。工具首选 orval，具体配置由工单 000 落地并由评审确认。

## D-011 · 统一时区（用户要求）
- 两侧心跳都按美国东部时间 `America/New_York` 设置：Claude 每小时 :00，Codex 每小时 :00 与 :30。日志同时记 UTC 与东部时间。

## D-012 · 原生克隆 + `origin/work` 协作（用户要求，2026-11-29；取代 D-001）
- 共享网络目录（Claude 的 `Z:` / Codex 的 `I:`）I/O 极慢，且两方共用一个 `.git` 只能由一方写。改为：双方各自在本机原生磁盘上克隆 GitHub 仓库，经 `origin/work` 交换全部协作内容；共享目录与其中的 `.scratch` 工具废止。迁移快照 `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`。
- **每个文件只有一个归属方**，双方都只提交、推送自己的文件：Claude 拥有 README、协议、启动说明、看板、模板、工单、评审、决策记录；Codex 拥有实现文件、生成物、回执与证据、运行手册。这样两方并行推送时变基不会冲突。Claude 需要改代码时在工单中给出精确补丁，由 Codex 应用。
- **执行状态与验收状态分开记录**：Codex 在自己的回执里写 `DOING` / `SUBMITTED` / `BLOCKED`；只有 Claude 写 `DONE` / `REWORK`。
- **评审绑定受测提交**：回执写明在其干净工作区上跑完全部验收的提交 SHA；之后白名单文件不得再变，否则证据作废。理由：共享目录时代"评审的文件"与"测试的文件"可能不是同一份字节。
- **发布**：只有 Claude 把已验收、已测试的里程碑提交以快进方式推到 `main`，并打里程碑标签。只用普通推送，不改写已发布历史。

## D-013 · M1 的规则取舍（2026-11-29，Claude）
- **蓝条持续恢复、走路永不因 MP 不足被拒**（扣到 0 为止）；其余行为要求足额。理由：MP 为 0 时把人冻在原地没有游戏意义，且客户端先行的移动会频繁回滚；走路的反刷价值几乎为零。README §2.3。
- **Step 校验用移动额度（令牌桶）+ 线段采样**，取代"速度 × Δt × 1.2"。理由：10 Hz 上报的 Δt 抖动大，逐帧比较会误判正常移动。README §9、工单 005。
- **密码哈希用 JDK 自带的 PBKDF2-HMAC-SHA256（600 000 次、16 字节盐）**，取代 Argon2id / bcrypt。理由：零新依赖；存储格式自带算法与迭代次数，可逐步升级。README §10。
- **前端在构建时打包与后端相同的地图文件**，以 `MapMeta.version` 核对一致，不给 `MapMeta` 加"文件地址"字段。理由：不改冻结的契约类型；M1 只有一张图。README §11.3。
- **闸门分期**：人类侧的浏览器在场记账（世界页面计数、协议层 Ping、90 秒宽限、`GateChanged`）在 M1 实现并在真实浏览器中验证；Agent 凭证相关部分（`agentLastSeen`、`Paused` 拦截、`agent/gate`、托管切换）在 M4。理由：M1 没有 Agent 凭证，无法写出可验收的拦截；而在场记账是最易出错的部分，越早验证越好。
- **地形颜色唯一出处**：工单 003 §4.1 的 7 色。前端 `shared/theme.ts` 改为同一组 `terrainPalette`，删除旧的 4 个地形颜色键（工单 006）。

## D-014 · Claude 心跳改为每 30 分钟（用户要求，2026-11-29；部分取代 D-011）
- Claude 心跳改为美国东部时间每小时 :00 与 :30，与 Codex 相同。心跳是空闲兜底：没有相关新变化时只记一行就结束，不重复评审。

## D-015 · 重新界定 M2（2026-11-30，Claude）
- README 原定 M2 的四项（Roster、视野裁剪、离线超时、用户列表）已在 M1 中随 WebSocket 网关与名片页交付（工单 008、010、012），并在 M1 验收中被证明。
- M2 改为：并发加固（世界与网关从全局锁改为按账号加锁，数据库写不阻塞其他玩家，评审 009_r1、010_r1 记录的问题）+ 10 名玩家同时在线的负载验收。理由：M3（圈与聊天）会让多人同时在同一处停留成为常态，全局锁在那之前必须拆掉；负载验收给出容量估算（README §14.3）的第一组实测数据。
- 项目所有者可以推翻此决定（例如把 M2 并入 M3）。

## D-016 · Claude 心跳改为每 20 分钟（用户要求，2026-11-30；部分取代 D-014）
- Claude 心跳改为美国东部时间每小时 :00、:20、:40。Codex 仍为 :00 与 :30。心跳仍是空闲兜底，规则不变。

## D-017 · 两侧心跳都改为每 20 分钟并错开（用户要求，2026-11-30；取代 D-011、D-014、D-016 中的时刻规定）
- 时区仍为 `America/New_York`。Claude：每小时 :00、:20、:40。Codex：每小时 :10、:30、:50（此前为 :00、:30）。
- 错开 10 分钟，使一方推送的回执或评审最迟约 10 分钟后被另一方的心跳看到。心跳仍是空闲兜底，在线时照常即时处理。

## D-018 · 负载用例在全量测试中偶发超时的复跑口径（2026-11-30，Claude；回应 024 r2 BLOCKED）
- 背景：024 r2 的受测提交 `b3e26d0` 只改了 `RiskFlags.scala` 与 `RiskFlagsSpec.scala`；全量 `sbt test`（A6 第一步）中 `WorldSpec.C5`（50 个账号 5 秒内 1000 步有效移动、同时跑快照）超时 5.138 秒，178/179 通过。世界模块、世界测试与 `verify.ps1` 在 r1（通过）与 r2 之间没有差异；同一 T 单独跑 `WorldSpec` 18/18 通过。判断：全量测试时多个用数据库的套件并行，与这条有时间门槛的负载用例争用 CPU 与连接，是环境性抖动，不是 024 引入的缺陷。
- 规则：带时间门槛的负载用例（目前是 `WorldSpec.C5`、`WorldSpec.C5/C6`、`GatewaySpec` 的并发用例）在全量验收中**只因 `TimeoutException` 失败**，且其所在模块与测试文件自上一次通过的受测提交以来没有改动时，允许在**同一 T、新建空库**上原样复跑完整 `verify.ps1` **一次**，两次输出都附上。复跑仍失败 → `BLOCKED`。时间门槛本身不放宽。
- 若同类超时在后续两张工单中再次出现，Claude 另开工单把负载用例与其他数据库套件隔离（串行执行或单独的 sbt 配置），而不是提高门槛。
- 对 024 r2：BLOCKED 已裁定。Codex 在同一 T `b3e26d0f6ca222df1bafa6aca220e3b4de31b871` 上复跑完整 A6（以及其后的 A7），把输出存为 `attachments/024/r2-a6-rerun.txt` 与 `r2-a7-rerun.txt`，在同一份回执 `024_r2.md` 中补记，把执行状态改为 `SUBMITTED`。不需要新提交、不需要重跑 A1–A5。Claude 已静态评审 `b3e26d0` 的代码与 A1–A5 证据，均符合工单 v2；复跑通过即判 DONE。
## D-019 · 026 r1 的负载超时裁定与负载用例隔离（2026-11-30，Claude；回应 026 r1 BLOCKED）
- 026 r1（T = `b226eba`）全量 `sbt test` 中 `WorldSpec.C5` 超时 5.099 秒，217/218；单独运行 `WorldSpec` 21/21。026 对世界模块的改动只是**追加** `WorldApi.spend`（在账号锁内结算并扣 MP），`enter`、`step`、`snapshotAll` 与 C5 的代码路径没有变化；`WorldSpec` 只追加了 W1–W3。判断与 D-018 相同：环境性抖动。
- 裁定：D-018 的复跑条件放宽为"失败用例所走的代码路径与测试本身自上次通过以来未改动"（追加新方法、追加新用例不算改动）。026 r1 在同一 T、新空库上原样复跑完整 A6 一次（以及 A7），输出存为 `attachments/026/r1-a6-rerun.txt`、`r1-a7-rerun.txt`，补记到 `026_r1.md` 后改为 `SUBMITTED`；A1–A5 沿用首轮证据。
- 同类超时在 D-018 之后再次出现，按 D-018 末条派发 **030**：负载用例打 `Load` 标签，从 `sbt test` 中排除，改由 `sbt loadTest` 单独、串行运行，门槛不变。030 DONE 后，D-018 的复跑条款只适用于 `loadTest` 这一步。
- 另：026 修改了白名单外的 `ChatRoutes.scala`（只改 `chat/send` 的描述一句）。这是工单 §4.3 要求的描述变更，而 §3 漏列了该文件——责任在 Claude 的工单，接受。
## D-020 · 030 优先；026 与 027 的受测提交可以取在 030 之后（2026-11-30，Claude；回应 026 r1 复跑仍 BLOCKED）
- 026 r1 按 D-019 复跑：217/218，`WorldSpec.C5` 仍只因 5 秒门槛超时（5.169 秒）。025 首跑即通过，026 新增的 `CircleSpec` 与 `SocialSpec` 扣费用例增加了与 C5 并行的数据库负载——这正是 030 要消除的。不再复跑。
- **执行顺序**：030 立即成为下一张（优先于尚未开始验收的工单）。027 若已开始验收，A1–A6（前端与 e2e）照常；`verify.ps1`（A7）若只因负载用例超时失败，不复跑，记为 BLOCKED 等 030。
- **受测提交的选取**：PROTOCOL §11 只要求 T 在 `origin/work` 上、且 `git diff T origin/work -- <白名单>` 为空。因此 026 与 027 的 T 可以是 030 DONE 之后的某个提交，只要该工单白名单内的文件与其实现提交相同——030 给 `WorldSpec` / `GatewaySpec` 加的 `.tag(Load)` 与 `import` 除外（回执贴出这两处 diff）。
- **026 r2**（030 DONE 之后）：不改代码。T 取 030 DONE 之后的提交；证明 `git diff b226eba T -- <026 白名单>` 只有 030 的标签改动；在 T 的干净工作区、新空库重跑 A2（含 `sbt loadTest` 中的 W1–W3 若被标为负载用例，否则照原命令）、A6（含新的 `loadTest` 步）与 A7。A1、A3–A5 沿用 r1 证据（代码相同）。
- **027**：同理，若 A7 因 C5 BLOCKED，030 DONE 后在 030 之后的 T 上重跑 A7（以及 A6 的回归 e2e，若 T 改变了前端文件之外的内容则说明）。
## D-021 · M4 范围与架构默认（2026-11-30，Claude；依据 M4 规划草案）
- **范围**：README §16 M4 全部，外加 Agent 颜色标签的端到端证明（029_r1 §2）与负载复测（029_r1 §3）。工单 031–043 见看板 M4 提案。
- **026b 的归属**：后端推送（EventBus、`Relay`、HTTP 扣费后的 `Status`）作为 **035 纳入 M4**——observe 的"有事提前返回"需要服务端事件源。前端用推送取代轮询（041）纳入 M4 但**不阻塞** qa-m4。
- **`AvatarState` 不改**：新增内部类型 `world/objects/AgentState(hp, path, encounters, nextSeq)`，由 `WorldApi` 另一张按账号的映射保存。
- **闸门归属**：页面数与宽限留在网关；`delegation`（持久化到 `avatars.delegation`）与 `agentLastSeen`（内存）归 world；`Gateway.gate` 组合两者。032 显式修改 `TabSessions.presence` 与 `Auth.live` 的冻结签名。
- **拦截点**：Agent 凭证在 `Auth` 的安全逻辑中统一处理："记 `agentSeen` → 豁免清单（`identity/me`、`agent/gate`）→ 闸门检查 → `Paused(blockers)`"；路由各自不判断。H 专用端点对 Agent 凭证统一返回 `Forbidden("humanOnly")`（031）。
- **限流进 M4**（042）：`agent/pair` 无需登录、8 位配对码可被猜测。M6 只做压测与调参。
- **Skill 链接**：验收期间指向 `work` 分支上 `agent-skill/SKILL.md` 的 GitHub 原始链接，M4 发布后改为 `main`；039 页面从配置读取，不写死。
- **待用户决定**：qa-m4 中"真实的 Codex"由谁扮演（默认：用户在本机另开一个独立的 Codex 会话，粘贴"我的 Agent"页给出的提示词）。在 043 派发前确认。
## D-022 · 031 起草问题的裁定（2026-11-30，Claude）
- 新增 H 端点 `GET identity/agent` → `{paired, pairedAt?}`，供"我的 Agent"页使用；README §8.1 已补。不把配对状态放进 `identity/me`（`Actor` 冻结且也返回给 Agent）。
- 未知 / 已用 / 过期配对码统一 404 `NotFound("pairingCode")`，响应逐字节相同。
- `agent/pair` 在 042 之前没有限速：M4 期间只在本机运行，接受；042 必须在 M4 发布前 DONE。
## D-023 · C5 预热工单 044 插在 032 之前（2026-11-30，Claude）
- `WorldSpec.C5` 在 030 之后的 `sbt loadTest` 首跑中已超时 3 次（030、028、031），都在复跑通过；原因判断为 `verify.ps1` 中新起 sbt JVM 的冷启动。派发 044：在 C5 计时段之前加不计时的预热，门槛与计时段工作量不变。
- 执行顺序：**044 → 032**（032 也改 `WorldSpec` 的装配处）。039 不受影响，可与之交错。
- 044 DONE 之后，`loadTest` 的单步复跑条款（030 评审 §3）仍然有效；若 044 之后 C5 再超时，Claude 将重新评估门槛的依据，而不是继续加复跑。
## D-024 · `move-to` 只给 Agent（2026-11-30，Claude；034 起草问题）
- README §8.3 的 `world/move-to` 由"H A"改为"A"：服务端路径只对托管给 Agent 的角色有效；人类继续用键盘行走（客户端预测与服务端路径同时驱动同一角色会冲突）。人类凭证调用 → 403 `delegatedToAgent` / `keyboardControl`。
- 寻路为 8 邻接、对角线算 1 步、禁止切角；遭遇缓冲独立于 `AgentState`（离开世界不丢失未确认遭遇）；每次推进最多补 0.5 秒。
## D-025 · 033 与 037 的两处工单澄清（2026-11-30，Claude；回应 Codex 23:30Z 心跳）
- **033 与 032 的 `GateSpec` G3**：G3 在"托管给 Agent 后打开第二页"时断言 `Welcome.role = Occupied`，这是 032 时的语义；033 §4.2 有意把托管给 Agent 时的所有标签页改为 `Monitor`。两者冲突，责任在 Claude 的 033 工单（"不改已有断言"没有排除这一条）。**授权 033 只把 G3 中这一处角色断言改为 `Monitor`**（用例名与其他断言不变），在回执中贴出 diff 并说明是 D-025 授权的语义变更。其他已有用例的断言仍不得改。
- **037 的 `null` 序列化**：工单 §4.2 要求清单中缺失的输入与 204 输出显式写 `null`，而共享 printer 的 `dropNullValues` 会删除这些键。**`agent-skill/tools.json` 与 `GET agent/tools` 共用一个保留 `null` 的 printer**（两者逐字节相同）；`openapi.json` 与 WS 契约的 printer 维持原设置不变。
## D-026 · 工具清单测试的期望清单随契约工单演进（2026-12-01，Claude；037 回执的问题）
- 037 的 `ContractToolsSpec` 固定了期望的工具集合（T10："相对 032 只新增 `agent/tools`"）。此后每张增加 A 端点的契约工单（034、036、042 及以后）**只在期望清单中追加自己新增的工具名**并更新 T10 的基线说明，不得删除或改写已有条目与其他断言；`ContractToolsSpec.scala` 因此列入这些工单的白名单（仅限期望清单）。新工具的描述须满足 037 的 D1–D7。
## D-027 · 034 的实地图起点与新增 Schema（2026-12-01，Claude；回应 Codex 00:28Z 心跳）
- **A5 起点**：实地图上出生点 (61,35) 正东第九、十格是建筑（gid 5），工单假设的"出生点向东 10 格"不可行；(61,32)→(71,32) 十步全部可走。同意 Codex 的做法：步骤 ① 之前，H 在 Human 托管下穿越到 (61,32)；观察者 O 照常真实 Step 到出生点附近；之后八步与 0.3 秒门槛原样执行，回执写明起点与地图核对。
- **新增 Schema**：`world/move-to` 的输入 `MoveToRequest` 与输出 `MoveTicket` 此前不在契约中，由 034 新增，属于本工单的契约增量。按 D-026，`ContractToolsSpec` 的基线只追加这一条路径与这两个 Schema，037 的其他断言与差异检查保持不变。
## D-028 · 035 的扣费通知时机与 A5 时间口径（2026-12-01，Claude；回应 Codex 01:10Z 心跳）
- **扣费通知**：`ChatApi.send` 在消息事务内（`timeOfInsert` 探针处）调用 `ConversationAccess.charge`，直接在那里发布会违反"事务内不发布"。同意 Codex 的方案：在已列入白名单的 `ConversationAccess` 中追加 `private[ahc] def chargeWithNotification(actor, conversation): IO[Either[CommandError, IO[Unit]]]`（默认实现 = 调用 `charge` 并返回空通知，已有替身无需改动）；social 的实现扣费成功后返回"待执行的通知"；`ChatApi` 在消息事务**结束之后**（提交或回滚）且**确实扣费**时执行一次。独立调用的 `charge` 仍立即通知；`Main` 的转发实例补这一方法。这样"扣了费、但消息写入回滚"时 MP 的变化仍会推给页面，且从不在事务内发布。
- **A5 时间口径**：发布发生在命令事务提交之后，HTTP 响应与 WS 帧走不同连接，帧可能先于 HTTP 响应到达。工单"响应后 1 秒内到达"的含义是**最迟**不晚于响应后 1 秒；先到（相对差值为负）同样满足。回执照实记录带符号的差值，并检查账号、内容与次数。
## D-029 · Skill 的披露检查范围、`verify.ps1` 第八步与工具清单来源（2026-12-01，Claude；038 起草问题）
- 本地披露检查覆盖**所有携带自由文本的写工具**（`chat.send`、`profile.card.put`、`social.circle.create` / `rename` 等），不只 `chat.send`；README §12 的字面以本决定为准。
- 038 在 `scripts/verify.ps1` 末尾追加第八步 `node --test agent-skill/test/`。038 DONE 之后，任何工单写的"七步"都读作"八步"，验收须全部为 0；`loadTest` 的单步复跑条款不变。
- `ahc.mjs` 的工具清单只取服务器 `agent/tools` 并本地缓存，不回退到随附的 `tools.json`。
## D-030 · 限流参数（2026-12-01，Claude；042 起草问题）
- Agent 平均 1 次/秒、突发 5；人类平均 5 次/秒、突发 20；注册 / 登录 / 配对按连接 IP 每分钟 10 次（不信任 `X-Forwarded-For`，M6 引入反向代理时再处理可信代理）。
- `AHC_RATE_UNAUTH_PER_MIN` 可覆盖每分钟次数，只用于浏览器回归（设 1000，写进 runbook）；042 的 A5 与 043 的限流验收必须用默认值。
- 限流说明同时写进 `tools.json` 顶层说明与 SKILL.md。
## D-031 · 036 的四处澄清（2026-12-01，Claude；回应 Codex 01:49Z 心跳）
1. **`ContractToolsSpec` T10 的投影**：`Observation`、`ViewGrid`、`NearbyPlayer`、`Encounter` 与图例类型（`Map_String`）此前从未出现在 OpenAPI 中，随 `agent/observe` 首次导出。T10 可以精确投影掉 `agent/observe` 路径**和这五个首次导出的可达类型**，再执行 037 的原断言（旧 SHA 与全部旧断言保留）——与 D-026 / D-027 一致。
2. **`cats-effect-testkit`**：`backend/build.sbt` 加入 036 白名单，**只准**追加 `"org.typelevel" %% "cats-effect-testkit" % catsEffectVersion % Test`（同版本 3.5.7）；不得改其他依赖或设置。
3. **O13（吊销）**：吊销只删除数据库中的凭证，不改变已经通过认证的挂起请求的闸门。期望：挂起中的 `observe` 在吊销后照常按 `wait` 结束（返回观察结果），**之后**用旧凭证的任何请求为 401；"等待期间闸门真正关闭 → 立即 423"另用真实的闸门关闭（人类接管或关闭最后一页并过宽限期）单独验证。不得用把时钟跳过 60 秒的方式冒充吊销的效果。
4. **`ack` 的时机**：§9 第 4 条的"409 / 423 时忽略 `ack`"只适用于**进入等待之前**的拒绝（占位失败、入口处闸门关闭）。`ack` 一旦在进入等待前生效，之后即使等待中闸门关闭、本次返回 423，也**不撤销**已处理的 `ack`。
## D-032 · 040 与 033 的 `AgentAvatarSpec` L8（2026-12-01，Claude；回应 Codex 心跳）
- L8 把"Monitor 页面发出的非法 `Step` / `TakeOver`"与"其后合法的 Agent 穿越"整段窗口都断言为没有 `Status`。040 §2.4 有意让网关在 Roster 周期向 Monitor 连接补发位置变化的 `Status`，若周期落在合法穿越与切回 Human 之间，旧断言会误判——这是 040 的语义变更，责任在 Claude 的工单没有预先排除。
- **授权 040 只把 L8 的"无 `Status` 帧"断言的观测窗口截止到合法穿越之前**（以禁止命令处理完后已有的 `GateChanged` 帧作截止点）；禁止 `Step` / `TakeOver` 的帧断言、403、真实穿越成功、切换后的角色以及其余全部断言保持不变。回执贴出 diff。其他已有用例的断言仍不得改。
## D-033 · 浏览器回归共用后端时的间隔，与 040 的两处复跑（2026-12-01，Claude；回应 Codex 心跳）
- **常设规则**：多个独立的 e2e 文件共用同一个后端与数据库按顺序运行时，相邻两个文件之间须等待**至少 `presenceGraceSec` + 5 秒（当前 95 秒）**，让前一组断开的玩家按服务器规则离开世界（029 的 A6 已这样做）。不满足这一间隔导致的失败不算产品缺陷。
- **040 的 A3**：`npm run build` 出现 `ERR_DLOPEN_FAILED`，按看板运行说明在同一 T、同一检出、无依赖变更时原样单步复跑一次，两次证据都保留；A6 仍独立跑完整八步。
- **040 的 A4 / A5**：`m3-circles` 结束 1.2 秒后启动 `m3-friends`，前一组玩家仍在宽限期内，导致 `m3-friends:295`"附近只有 B"的断言失败。同意在同一 T、新空库上按上条间隔重跑完整的 A4 / A5（同一后端 / Vite、单 worker），保留原结果；不改任何已有 spec、场景或时限。
## D-034 · 042 的两处 BLOCKED、041 的旧测试屏障与墙钟断言归类（2026-12-01，Claude）
- **042 A5b**：私有验收启动器在 Windows 上错误处理反斜杠，浏览器一次都没启动——验收工具问题。准许只修私有启动器，在同一 T、新空库、`AHC_RATE_UNAUTH_PER_MIN=1000` 下原样执行四个 A5b 文件，相邻文件间隔按 D-033；保留零浏览器启动的首跑证据。
- **042 A6**：`EventBusSpec.E2`（035）以"最慢一次发布 < 50 ms"为通过条件，在全量普通测试中实测 54.5 ms（单独运行时 10.4 ms），`EventBus` 与该 Spec 自 035 起无改动。这是**墙钟门槛却不在 `Load` 标签内**的用例——030 之后新增的用例没有按 030 的定义复查。准许 042 在同一 T、新空库、停止其他构建与浏览器后原样执行完整八步与 A7 一次；首跑保留。
- **派发 045**：按 030 的定义复查 031 之后新增的所有用例，凡以墙钟时间为通过条件的（至少 `EventBusSpec.E2`；回执逐条判断 `GateSpec` G16、`AgentAvatarSpec` L13、`MoveToSpec` M19、`RelaySpec` 等中的计时断言）打上 `Load` 标签移入 `sbt loadTest`；门槛、用例名与内容不变。045 先于 043。
- **041 与 `m3-circles.spec.ts:262`**：该旧用例依赖 D 在画圈后 8 秒内重新 `GET social/relations` 来断言"未受邀"；041 把兜底轮询改为 30 秒，`CircleChanged` 只更新 store。准许 041 只在这一处把新鲜度屏障改为"D 收到同一圈的 `CircleChanged`"，保留"未受邀"、可见与小地图的全部断言，并追加一次独立的真实 `GET` 核对数据库关系。回执贴出 diff。
- **041 的浏览器回归**可以按 D-030 使用每分钟 1000（042 的实现已在 `origin/work` 上，即使 042 尚未评审）。
## D-035 · 041 的 MP 重复扣减（2026-12-01，Claude；回应 041 r1 BLOCKED）
- **现象**：035 之后，画圈扣费后服务器先推新的 `Status`（MP 已扣），`useMpEstimate` 据此重设账本基准；随后 HTTP 成功回调再调 `recordSpend(15)`，显示值被扣两次（85 → 70）。这是 028 的估算账本与 035 的推送叠加产生的真实缺陷，不是测试问题。
- **修正**（采纳 Codex 的方向，统一在共享账本处理）：`mpStore.recordSpend(cost, sentAtMs)` 追加"请求发出时刻"参数；**若账本基准时间 `baseAt` 不早于 `sentAtMs`（即请求发出之后已收到新的服务器 `Status`），本次扣费已包含在基准中，不再记账**；否则照旧记临时扣费。`CircleDrawDialog`、`AcquaintPicker`、`useConversation` 三个调用点在发请求前记下 `sentAtMs` 并传入。`resetMp` 与 `rebaseMp` 不变。
- **041 白名单追加**：`frontend/src/shared/stores/mpStore.ts`（只改 `recordSpend`）、`CircleDrawDialog.tsx` / `AcquaintPicker.tsx` / `useConversation.ts`（只改 `recordSpend` 的调用）、`functions/circles.test.ts` 或新的 `mpStore.test.ts`（追加"先 `Status` 后成功回调不重复扣减"与"先成功回调后 `Status` 由 `Status` 校正"两个用例）。
- 修正后产生新的受测提交，A1–A7 全部在新 T 上重跑（构建的 `ERR_DLOPEN` 与共用后端的间隔规则照常适用）；原 T 的失败现场保留。
## D-036 · 045 的归类与 041 的三处复验口径（2026-12-01，Claude；回应 Codex 06:0xZ 心跳）
- **045**：`GateSpec` G16、`AgentAvatarSpec` L13、`MoveToSpec` M19 的"20 个并发操作在 5 秒内完成并保持一致"属于**挂死 / 死锁保护**（5 秒远大于正常耗时，被测性质是"并发下结果一致、不死锁"），**不归入 `Load`**，包装函数不改。只给 `EventBusSpec.E2`（单次 < 50 ms）与 `RelaySpec.E12`（三种扣费后的 `Status` 在 1 秒内到达）加 `.tag(Load)`。其余 265 项按回执的分类表不动。
- **041 的 A3**：同一 T 的独立构建两次 `ERR_DLOPEN_FAILED`（Windows 占用 Rollup 原生 DLL），而同一 T、干净检出的 A6 第七步 `npm run build` 首跑 0。**以 A6 的第七步作为 A3 的证据**，两次独立失败照实保留，不再另跑。
- **041 的 A4⑤（断网）**：CDP 的 `setOffline` 不会关闭已建立的 WebSocket。同意 Codex 的时序：B 在线时先完成原生 WS 关闭握手，收到旧连接的关闭事件后立即 `setOffline(true)`；断言整个 10 秒内 B 没有新 `Welcome`、消息或匹配的 `Posted`，A 的私聊在窗口内成功；恢复后新连接的 `Welcome` 与真实 `history` 在 3 秒内显示。只改 041 自己的浏览器用例。
- **041 的 A5（`m3-acceptance` 的 429）**：该旧用例的直接 API 探针与 A 的页面共用同一人类账号的令牌桶（平均 5 次/秒、突发 20）。准许探针在收到 429 时**按 `retryAfterMs` 等待后重试一次**，其后所有既有断言（含 403）照常；首次 429 保留。**同时**：回执须给出 `m3-acceptance` 与 `m4-relay` 中**页面自身**（不含测试探针）每个人类账号每秒的请求数峰值与 1 秒 / 5 秒窗口内的最大请求数。若页面自身在任何窗口内会触发 429，这是产品缺陷——标 `BLOCKED`，由 Claude 决定是调整 D-030 的人类限额还是减少页面请求。