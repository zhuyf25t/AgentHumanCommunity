# 工单看板

> 由 Claude 独自维护（PROTOCOL §3、§6）。Codex 不改本文件；执行状态写在 Codex 自己的回执里，下表"执行"一列由 Claude 抄录，以回执为准。
> 看板状态：TODO（已派发）· DONE · REWORK · WITHDRAWN。回执执行状态：DOING · SUBMITTED · BLOCKED。

**项目状态**：🔧 **打磨期**（[D-067](shared/decisions.md)，2026-12-07 起）：Claude 负责全栈，以单 / 多 Agent 实测驱动迭代；Codex 协作方暂停。**M5.2 已发布**（D-066）。M4.5 → M5 → M5.1 → M5.2 全部发布；双方定时心跳暂停。**M6 总工单 [067](tickets/067_ops-m6_public-deploy.md) 已规划、未派发**：等用户回答其中 §2（服务器位置、域名、注册方式、备份存储、服务器访问）；066 建议作为 M6 第一张。
**协议第五版（即时生效）**：整个前端归 Claude（除 `src/generated/**`、`e2e/**`、`orval.config.ts`、`playwright.config.ts`、`scripts/**`）；048 中已在进行的前端逻辑改动按原白名单完成。改契约时两边在同一个提交上适配，用真实后端跑通主要操作后再验收。

## M6 上线（**规划中，未派发**）

范围按 README §16 的 M6 行与 §14。用户回答 067 §2 后，Claude 拆成 068 起的子工单并恢复心跳。

| 项 | 内容 | 谁做 |
|---|---|---|
| 067 | [M6 总工单：公网部署、HTTPS、备份恢复与压测](tickets/067_ops-m6_public-deploy.md) | **规划**；W0 = 066，W1–W6 / W9 Codex，W7–W8 Claude |

## M5.2 前端全量优化（✅ 已发布，[D-066](shared/decisions.md)）

用户把前端全量交给 Claude 重新设计；心跳暂停期间由用户手动转交 prompt 推进。审核通过、Claude 复查后发布 `main` / `m5.2`。

| 项 | 内容 | 谁做 |
|---|---|---|
| F6 | 前端全量优化：世界页（大地图、HUD、动作栏、状态条、手机布局）、聊天与通讯录、统一框架 `HubLayout`（主页 / Agent / 名片 / 用户列表）、清理旧样式 | Claude · 首个候选 `32712c3` → 065 r1 提前反馈 5 项（大地图锚点、通讯录点击、手机布局、名片缓存与长文本、触屏提示）已在 `1a412a3` 修复；065 r2 A5（滚动条出现后视口变小导致锚点 / 「定位」/「回到我」偏移）在 `dfe08ac` 修复：大地图视口隐藏原生滚动条，「定位」至少放大到 3×。065 r3（横向滚动被当成缩小、整数取整平局跨格）在 `5766643` 修复。手机打开大地图即 3× 对准自己在 `88fa303`。065 r3（经 Vite 十人延迟 480 ms：新组件在世界页逐帧重渲染时开销大；桌面 640–673 px 误判为手机）在 `7d35692` 修复：头像 / 图标缓存与 memo、聊天面板与 MP 估算按需订阅、HUD / 小地图 / 动作栏 memo，开发模式下走路时 React 耗时约降 87%；手机按 CSS 视口 < 640 px 判断，3× 直接打开无闪动。**已发布 M = `7d35692`** |
| 065 | [M5.2 前端全量优化：代码审核 + 真实后端回归](tickets/065_qa-m52_frontend-overhaul-review.md) | Codex · r2 BLOCKED → [评审 r2](reviews/065_r2.md)：A5 关闭；**v1.1 范围**：更新 `m1-map`/`m1-walk`/`m4-relay`/`diag-hidden-movement` 旧基线与 `m45-qa-world` 夹具；十人延迟做 A（`m5.1`）/B（M，经 Vite）/C（M 局域网包直连）对照，A、B 相当则不阻塞 M5.2。r3 BLOCKED（经 Vite 十人延迟、桌面 640–673 px 默认倍率）→ [r4 DONE](reviews/065_r4.md)，M = `7d35692` |
| 066 | [移动确认逐步配对（Walk 序号）与开发链路下十人终点一致](tickets/066_be-world_walk-ack-seq.md) | Codex（后端 + 契约）+ Claude（前端适配）· **提案，未派发**，等用户决定 |

## M4.5 体验重构 — ✅ 已发布

**M4.5 已发布**（2026-12-02）：`main` = `5e98c3eeaef2508db9ebf93849af3960a38e2a03`，附注标签 `m4.5`（对象 `0eba5d7`），`git ls-remote` 已核对。验收见 [055 r1](reviews/055_r1.md) + [055 r2](reviews/055_r2.md)。本次发布同时包含 057 与 Claude 的部分 M5 前端（主页 `/home`、升级进度）。

README §18；决策 D-047 – D-064。047 **WITHDRAWN**（D-047：相关 spec 由 055 重写）。051 **WITHDRAWN**（D-054：由 Claude 的 F1 完成）。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 048 | [按格移动、视线视野与点击寻路](tickets/048_be-world_grid-movement-vision.md) | 无（基于 `m4`） | **DONE**（[r2](reviews/048_r2.md)，T = `55ce2bc`） | — | `services/{world,realtime,agent,social}/**`（main + test）、v1.1 新增 `JsonConventionsSpec`、`RateLimitHttpSpec`、`ContractToolsSpec` 及仅因删改类型而需适配的 `backend/src/test/**`、`ContractExport`、`Main`（仅装配）、`contract/**`、`agent-skill/tools.json`、`src/generated/**`、`src/infrastructure/**`、`src/shared/**`（不含 `styles.css`）、`src/pages/world/**`、`frontend/e2e/**`、`scripts/load/**` |
| 051 | [模拟模式 `/dev/world`、`/dev/ui` 与一键截图](tickets/051_fe-dev_mock-mode-shots.md) | — | **WITHDRAWN**（D-054，由 Claude 的 F1 完成） | — | — |
| 049 | [Agent 身体模式与 `agent/wait`·`look`·`act`·`history`（含分级唤醒与 `Digest`）](tickets/049_be-agent_body-modes-wait-act.md) | 048 DONE ✔ | **DONE**（[r2](reviews/049_r2.md)，T = `4dcf183`） | — | （已完成） |
| 050 | [`ahc.mjs` 新命令、本地会话摘要与新 SKILL.md](tickets/050_sk-agent_cli-wait-skill.md) | 049 DONE ✔ | **DONE**（[r1](reviews/050_r1.md)，T = `dbdbd82`） | — | `agent-skill/{ahc.mjs,SKILL.md,README.md,test/**}`、`scripts/load/agent-sim.mjs`、`frontend/e2e/**` |
| 056 | [请求收件箱、互邀即成与拉人进临时圈](tickets/056_be-social_requests-inbox-circle-invite.md) | 049 DONE ✔ | **DONE**（[r1](reviews/056_r1.md)，T = `fc66d48`，含 Claude 的前端适配） | — | （已完成） |
| 054 | [请示主人：`Ask` / `Answered`（后端 + 契约 + CLI，含 CLI「至圈解散」修复）](tickets/054_be-agent_ask-owner.md) | 049、050、056 DONE ✔ | **DONE**（[r1](reviews/054_r1.md)，T = `96e8ebf`） | — | （已完成） |
| 055 | [M4.5 里程碑验收](tickets/055_qa-m45_milestone-acceptance.md) | M′ = `5e98c3e` | **DONE**（[r1](reviews/055_r1.md) + [r2](reviews/055_r2.md)）→ 已发布为 `main` / `m4.5` | — | `frontend/e2e/**`、`scripts/load/**`、回执与附件 |
| 064 | [修复 055 阻塞：SeekCrowd「在人群中走动」与验证套件稳定性](tickets/064_be-world_seekcrowd-mingle-test-stability.md) | 055 r1 的证据 | **DONE**（[r2](reviews/064_r2.md)，T = `cbfbc9b`；静止 12.5%） | — | `services/world/**`、`services/realtime/**`（main + test）、`backend/src/test/**`、`backend/build.sbt`（仅测试设置）、`scripts/verify.ps1`、`scripts/load/**`、`frontend/e2e/**` |

**M4.5 前端已完成（Claude 宣布功能冻结）**：F2（世界页：像素画布、深色玻璃 HUD、整高聊天面板、请示卡片、请求收件箱、名片气泡）与 F3（登录、名片、我的 Agent、用户列表页换成新主题）均已推送。**候选提交 M 的确定**：工作分支上已有 057（M5）的实现提交，为避免把未验收的代码发布到 `main`，**M 定为 057 DONE 之后的第一个提交**——M4.5 的发布因此会同时包含 057（发布说明中写明）。**057 已 DONE（[r2](reviews/057_r2.md)）→ M = `596f6e3cca1f312bb2b8d10e5ced98a3eddb0eeb`**，Codex 领取 055。世界外主页 `/home` 与「主页也算在场」在 M5（F4 + 059）。

## M5 永久关系与平衡 — ✅ 已发布

**M5 已发布**（2026-12-02）：`main` = `1a23d94a0a2a9dfa670b2c1ff2d0c7f49923124a`，附注标签 `m5`（对象 `bc5d950`），`git ls-remote` 已核对。验收见 [061 r2](reviews/061_r2.md)；其中 §2 记录了带进 M5.1 观察的已知长尾（WASD 偶发超标、请示中继繁忙时超过 1 秒）。

范围与验收按 README §16 的 M5 行与 §18.12–18.13：规则测试全部通过；一次 10 人以上的试玩（自动化：真实后端 + 脚本玩家与 Agent 混合）。

| 项 | 内容 | 谁做 |
|---|---|---|
| 057 | [永久好友：门槛（双方各 ≥ 3 条）、双方亲手确认、只接受人类凭证](tickets/057_be-social_permanent-friends.md) | Codex · **DONE**（[r2](reviews/057_r2.md)，T = `b220653`；随 M4.5 一起发布） |
| 058 | [永久群：圈主发起、成员各自选择、群主拉人](tickets/058_be-social_permanent-groups.md) | Codex · r1 BLOCKED（前端适配）→ [r2 DONE](reviews/058_r2.md)，T = `090d880` |
| 059 | [驱赶与 HP、屏蔽的完整效果、主页也算在场](tickets/059_be-world_repel-hp-home-presence.md) | Codex · [r1 DONE](reviews/059_r1.md)，T = `8f7ec21` |
| 060 | [数值调参与 10 人以上的混合试玩](tickets/060_qa-balance_tuning-playtest.md) | Codex · [r1 DONE](reviews/060_r1.md)，T = `77cf6cb`（`formingSec` 120 → 90） |
| F4 | 前端：升级进度与确认、表决卡片、群主拉人、驱赶与 HP 的视觉反馈、屏蔽、主页在场 | Claude · **DONE**（随 M5 发布） |
| 061 | [M5 里程碑验收](tickets/061_qa-m5_milestone-acceptance.md) | Codex · r1 BLOCKED（永久好友进度在达标后消失）→ Claude 修复 `1a23d94` → [r2 DONE](reviews/061_r2.md)，M = `1a23d94` |

## M5.1 局域网同玩 — ✅ 已发布

**M5.1 已发布**（2026-12-02）：`main` = `edc87f037a7bfd7f768c9d2ad9531958f0a0ed45`，附注标签 `m5.1`（对象 `0bd47f5`），`git ls-remote` 已核对。验收见 [063 r1](reviews/063_r1.md)；启动说明 [`LAN-PLAY.md`](../LAN-PLAY.md)。两台实体电脑与家庭 Wi-Fi 的最后一段由用户按 063 回执 A8 的清单实测。**D-064 的三个里程碑全部完成；M6（公网部署）不在本轮，等用户决定下一步。**

目标：用户在自己的电脑上一条命令启动试玩服务；同一 Wi-Fi 的朋友打开给出的地址进入同一个世界；两人各自配对自己的 Agent、独立托管与收回。

| 项 | 内容 | 谁做 |
|---|---|---|
| 062 | [局域网试玩包：一条命令开服，朋友打开地址就能一起玩](tickets/062_ops-lan_lan-play-package.md) | Codex · r1 BLOCKED（朋友侧 http 无 `crypto.randomUUID`）→ Claude 修复 `3d3e234` / `33c3bfc` → [r2 DONE](reviews/062_r2.md)，T = `edc87f0` |
| F5 | 前端：相对路径与同源连接核查、局域网地址显示与「复制给朋友」 | Claude · **DONE**：Skill 相对地址（`resolveSkillUrl`）、「邀请朋友」（`invite-friend` → `invite-panel`，`invite-url` / `invite-copy`，接 `lan/info`）、`newKey()` 修局域网 http；均在 062 r2 的正式 ZIP 上跨机验证 |
| 063 | [M5.1 验收：两台设备 / 两个账号 / 两个 Agent 的完整流程（自动化部分 + 留给用户实测的清单）](tickets/063_qa-m51_lan-acceptance.md) | Codex · [r1 DONE](reviews/063_r1.md)，M = `edc87f0`（A2–A6 引用 062 r2 同提交证据） |

### Claude 的前端工作（D-051、D-054）

| 项 | 内容 | 状态 |
|---|---|---|
| U0 | `frontend/src/ui/Gallery.tsx` 占位 | 已推送 |
| P1 | `frontend/prototype/world.html`：世界页高保真原型。可直接用浏览器打开 | 已推送（v2：聊天内容改为连贯的故事线） |
| P2 | `frontend/prototype/hub.html`（世界外主页）+ `shared.js` / `shared.css`（共享数据与聊天组件）+ world.html 右侧面板重做（分层列表、点开整列切换、`Ctrl+K`、请求收件箱与弹窗合并、选圈邀请、永久好友进度、永久群表决） | 已推送 |
| F0 | 像素素材引擎 `src/art/**`（地形烘焙、小地图、原创形象，纯函数 RGBA 缓冲 + 21 个单测）与 `styles.css` 新设计变量（与旧变量并存） | 已推送（本机 `tsc`、`vitest` 233/233、`vite build` 通过） |
| F2a | 世界画布换成 Canvas 2D 像素渲染 `src/infrastructure/canvas/WorldCanvas.ts`（原型画风：烘焙地形、原创形象与走路帧、他人平滑移动、视线雾、像素圈、名字标签），删除 Pixi 版 `WorldRenderer`；公开方法、`world-canvas` 与 `visible-avatars` / `visible-circles` 列表保持不变 | 已推送。**请 Codex 注意**：e2e 里依赖像素取色的断言（如 M4 的 Agent 颜色、血条颜色）请改用 `visible-avatars` 的 `data-controller`、`data-hp` 属性 |
| F1 | 模拟模式 `/dev/world`（真实地图 + 真正的世界画布 + 示例玩家与圈，WASD 本地按格走）、`/dev/ui` 路由；只在开发构建中注册（`dist` 中检索不到） | 已推送；已在本机 Vite 开发服务器 + 浏览器中目测：无控制台错误，8 个角色与 2 个圈正确显示 |
| F2b | 世界页 HUD 与右侧聊天面板换成原型布局 | **已推送两步**：① 全站深色玻璃视觉、新素材小地图；② 聊天面板改为整高右栏（360 px，世界区让位）：分层列表（@我 → 附近的圈 → 未读 → 最近 24 小时 → 全部折叠）、角标分级、点开会话整列切换（`chat-back` 返回）、「通讯录」视图收纳原好友栏与圈 / 群栏，永久群会话也列出；③ 请示卡片（`ask-card`，聊天面板顶部，Relay 实时增删）；④ 请求收件箱（`chat-requests-tab` → `requests-view`：待处理、排队数、错过的、「TA 还在附近 · 回一个搭话」、移除），画面上方的邀请提示**只弹一条**，其余由 `invitation-more`「还有 N 个请求 · 查看全部」进入收件箱。**仍待**：名片气泡。**请 Codex 注意 e2e**：① `friend-column` / `channel-column` 现在在聊天面板的通讯录视图里（先点 `chat-contacts`）；② 打开会话后列表隐藏，切换会话前先点 `chat-back`；③ 世界区宽度在聊天展开时减少 360 px；④ 同时只有一个 `invitation-prompt` |
| F2c | 名片气泡：点击画布上的角色打开（像素头像、名字、Agent / 人类、简介、标签、关系、距离；搭话、邀请进圈的选圈）；`player-popover`、`popover-greet`、`popover-invite`、`popover-pick-circle` | 已推送；本机浏览器验证 |
| F3 | 登录、名片、我的 Agent、用户列表页换成深色主题（四个页面样式表重写，输入框、按钮、提示均已核对可读） | 已推送；本机浏览器验证 |
| F4 | M5：世界外主页 `/home`、永久好友进度与确认、永久群表决卡片、驱赶与 HP 的反馈、屏蔽 | **进行中**：① 临时好友私聊的升级进度与「发起永久好友申请」（`promote-banner`）已推送；② 主页 `/home`（`home-page`：左侧导航 + 聊天面板的 page 形态，消息 / 通讯录 / 请求，链接到我的 Agent / 名片 / 用户列表，「进入世界」；世界页聊天面板加 `chat-home` 入口）已推送，WS 在场等 059；③ 永久群（058）已推送：圈主在圈菜单「保存为永久群…」（`circle-save-as-group` → `circle-group-name` → `circle-group-confirm`）、请求里的群表决 / 群主拉人用「加入 / 不加入」、群会话顶部表决进度（`group-voting`）与群主「邀请永久好友进群」（`group-invite` → `group-invite-pick`），已加入的 Active 群不看位置可发言；④ 名片气泡：Agent 的 HP 条（`popover-hp`）、驱赶（`popover-repel`，按 059 冻结端点）、屏蔽 / 解除屏蔽（`popover-block`）；HUD 头像为自己的像素角色。⑤ 059：主页以 `/ws?view=home` 连接（`bed0ae3`）、`Repelled` 的画布受击效果、击倒冷却倒计时（`hud-cooldown`）、被屏蔽者淡化。**DONE，M5 前端于 `1033c10` 冻结**（061 期间只修 BLOCKED 指出的缺陷） |

Claude 本机工具：便携 Node.js v22.23.5（`ahc-tools/node`），`npm ci`、`tsc`、`vitest`（208/208）、`vite build` 已在 `743dc2d` 上跑通。

---

**以下为 M0–M4 的历史记录。**

**协作方式**：第三版协议——各自原生克隆，经 `origin/work` 协作；`main` 只接收已验收、已测试的里程碑提交（PROTOCOL §2、§12）。迁移快照：`b74cb4cf0a435c296997055ea3c3c378c2be4ec3`。

**README 状态**：**已更新到第二轮**（2026-11-29），并包含 M1 规则取舍（决策 D-013）。README 是架构的唯一真相源；若发现它与工单冲突，写进回执"疑问与提议"。

## M0 骨架

**M0 已发布**（2026-11-29T17:16Z）：`main` = `5fe6176df55b03a86b03e270820ac687852ff901`，附注标签 `m0`（对象 `dcab120`）。验收见 [015_r1](reviews/015_r1.md)。

**M0 候选提交 M = `5fe6176df55b03a86b03e270820ac687852ff901`**
（包含 000–003 的已验收版本与 001、002 的受测状态，不含任何 M1 实现；M1 的第一个实现提交 `13f502b` 在它之后。）

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 015 | [M0 里程碑验收](tickets/015_qa-m0_milestone-acceptance.md) | 001、002 DONE ✔；候选提交 M（上方）✔ | DONE（[r1](reviews/015_r1.md)） | — | 只写 `collab/reports/015_*` 与附件；在 M 的独立工作区中运行，不改任何已提交文件 |

**运行说明**：使用**有头**浏览器的验收必须在不被其他人操作的独立桌面上运行，回执写明所用桌面（评审 023_r1 §3）。`verify.ps1` 第六步在 Codex 机器上偶发 `ERR_DLOPEN_FAILED`（Rollup 原生模块被占用，001 r2 与 015 r1 各一次）。此后各工单遇到时允许在同一 T 上原样复跑一次并附两次输出；复跑仍失败则 `BLOCKED`。多个 e2e 文件共用同一后端顺序运行时，相邻文件之间至少等待 `presenceGraceSec` + 5 秒（[D-033](shared/decisions.md)）。验收期间本机只运行一组验收，不得并行编译或启动其他后端 / 前端 / 浏览器（[D-040](shared/decisions.md)）。带时间门槛的负载用例在全量测试中只因超时失败、且其模块自上次通过以来未改动时，同样允许复跑一次（[D-018](shared/decisions.md)）。

## M1 一个人的校园

**M1 已发布**（2026-11-30T01:17Z）：`main` = `1031044d1b8125a4b3835518b52a3025b5c4c88e`，附注标签 `m1`（对象 `931b1c1`）。验收见 [014_r2](reviews/014_r2.md)。

**里程碑闸门**：
- M1 工单可以在 M0 发布之前领取和实现；M0 候选 M 已固定，之后的 M1 提交不影响 M0。
- 改 HTTP 契约的工单（016、007、008、009）必须串行：它们都会重新导出 `contract/*` 并重新生成 `frontend/src/generated/**`。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|
| 016 | [契约收紧：集合字段必填、整数严格](tickets/016_ct-strict_required-collections-integers.md) | 002 ✔：WS 导出、`gen-ws.mjs`、帧样例；000 ✔：OpenAPI 导出与 orval | DONE（[r1](reviews/016_r1.md)） | — | `shared/JsonConventions.scala`、`ContractExport.scala`、`ContractSchemaSpec`（新）、必要的 `import`、`contract/*.json`、`ws-frames.json` 的 `invalid`、`orval.config.ts`、`gen-ws.mjs`、`src/generated/**`、`contract.test.ts`、`wsFrames.test.ts` |



**M2 前置事项 → 工单 019（已 DONE）**（评审 009_r1、010_r1）：`WorldApi.live` 与 `Gateway` 各用一把全局互斥锁，且持锁时写数据库 / 调用世界操作；M2 多人同屏之前改为按账号加锁、数据库写在锁外。

**已知问题**（评审 010_r1 §3）：原生 WebSocket 客户端主动向服务器发 Ping 时出现 `invalid UTF-8 sequence`。v1 只有浏览器连接 `/ws`，不影响；M6 协议审查时复查。

### 提案（未派发）

M1 的全部提案都已派发。

## M2 多人同屏（重新界定，见决策 D-015）

**M2 已发布**（2026-11-30T08:17Z）：`main` = `27c332e7a38010ae97a06e5e691fbb9ad2a1fb6c`，附注标签 `m2`（对象 `f78696b`）。验收见 [020_r2](reviews/020_r2.md)。


| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|

**M3 规划**在 019 进行期间开始（搭话 / 临时好友、私聊、消息链、圈的完整生命周期、圈聊、左右栏）。

## M3 相遇

**M3 已发布**（2026-11-30T20:55Z）：`main` = `b5dc0ff5af223b7974444401f3b0d4b8f4579922`，附注标签 `m3`（对象 `cd4d334`）。验收见 [029_r1](reviews/029_r1.md)。Agent 颜色标签的端到端证明移到 M4 验收；实时推送 026b 与负载复测列为 M4 候选（029_r1 §3）。

README §16：搭话 / 临时好友、私聊、消息链、圈的完整生命周期、圈聊、左右栏、人 / Agent 颜色标签；验收标志：三个账号完成"绿圈 → 黄圈"全过程。永久群与永久好友在 M5。

**里程碑闸门**：改 HTTP 契约的工单（024 → 025 → 026）串行；前端工单在对应后端 DONE 后派发；最后一张 `qa` 工单的受测提交为 M3 候选。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|

### 提案（未派发）

| 提案 | 内容 | 实际依赖（具体产物或接口） |
|---|---|---|
| 026b | be-realtime：实时推送——`EventBus`、`ServerFrame.Relay(event)`（邀请、好友、圈变化、新消息）、HTTP 扣费后的 `Status` 推送；取代 027 / 028 的轮询。草案见 026 起草稿，非 M3 必需 | 026；010 / 019 的 `Gateway`（需改冻结签名） |

## M4 Agent 入场

**M4 已发布**（2026-12-01T13:24Z）：`main` = `b7203d6e6237550e75a25cb54f7e26ac7c8e0ef1`，附注标签 `m4`（对象 `4744e9e`）。验收见 [043_r1](reviews/043_r1.md)。发布后按 [D-043](shared/decisions.md) 暂停；047（043 spec 中 `m4-pairing` 旧断言等的修正）留作恢复后的第一张候选工单。

README §16：配对、托管切换、Agent 闸门、observe / move-to、遭遇、`tools.json`、`ahc.mjs`、SKILL.md、问卷；验收标志：一个真实的 Codex 通过 Skill 进入世界并和人类在圈里聊天，并以"Agent 暂停 / 恢复"为观测点重跑三个在场场景、短暂断网与人类接管。范围与架构默认见 [D-021](shared/decisions.md)。

**契约链（严格串行）**：031 → 032 → 037 → 034 → 036 → 042。**建议派发顺序**：031 → 044 → 032 → 037 → 033 → 039 → 034 → 038 → 035 → 040 → 036 → 042 →（041）→ 043。文件热点：`Auth.scala`（031 → 032 → 042）、`Gateway.scala`（032 → 033 → 035）、`WorldApi.scala`（032 → 033 → 034）。

### 已派发

| # | 工单 | 依赖（具体产物） | 看板 | 执行（取自回执） | 白名单（文件归属） |
|---|---|---|---|---|---|

### 提案（未派发）

| 提案 | 内容 | 实际依赖（具体产物或接口） |
|---|---|---|
## 已完成

| # | 工单 | 评审 | 受测提交 T |
|---|---|---|---|
| 000 | [契约端到端打通 + 双向可见性校验](tickets/000_ct-pipeline_contract-end-to-end.md) | [r1 DONE](reviews/000_r1.md) | `b3905e6c189f0e1f25943f9e2c8745fb69e0b023`（第二版协议） |
| 003 | [大礼堂片区 OSM → 100×75 瓦片网格](tickets/003_map-osm_auditorium-tile-grid.md) | [r1 REWORK](reviews/003_r1.md) → [r2 DONE](reviews/003_r2.md) | `b74cb4cf0a435c296997055ea3c3c378c2be4ec3`（第二版协议，迁移快照） |
| 001 | [本地 Postgres、Flyway、V1 迁移](tickets/001_db-infra_postgres-flyway-v1.md) | [r2 DONE](reviews/001_r2.md) | `dfe0b684c7072fba679219d4b657da28157a4cb4` |
| 002 | [WebSocket 帧契约导出与前端生成](tickets/002_ct-ws_frame-schema-and-codegen.md) | [r2 DONE](reviews/002_r2.md) | `5fe6176df55b03a86b03e270820ac687852ff901` |
| 004 | [后端读取地图：MapLoader → WalkGrid](tickets/004_be-world_map-loader-walk-grid.md) | [r1 DONE](reviews/004_r1.md) | `13f502b28761a19e826a6b7dc87693f900bb43e3` |
| 005 | [移动与蓝条规则（纯函数）](tickets/005_be-world_movement-vitals-rules.md) | [r1 DONE](reviews/005_r1.md) | `401c3b609e1b1c08e42d215193ed3e92d784a64c` |
| 006 | [前端画出大礼堂地图](tickets/006_fe-world_pixi-map-render.md) | [r1 DONE](reviews/006_r1.md) | `958c77ec5b7a86a71615a9fb1fbb6b1d99b77a13` |
| 015 | [M0 里程碑验收](tickets/015_qa-m0_milestone-acceptance.md) | [r1 DONE](reviews/015_r1.md) | M = `5fe6176df55b03a86b03e270820ac687852ff901`（已发布为 `main` / `m0`） |
| 016 | [契约收紧](tickets/016_ct-strict_required-collections-integers.md) | [r1 DONE](reviews/016_r1.md) | `6bb884b6f8d7c704b5914a4d6a5744beff9fe8ba` |
| 007 | [账号与会话](tickets/007_be-identity_accounts-sessions-auth.md) | [r1 DONE](reviews/007_r1.md) | `48ef22459fe150baf859043acb84359201db726f` |
| 008 | [名片与用户列表（后端）](tickets/008_be-profile_cards-directory.md) | [r1 DONE](reviews/008_r1.md) | `5862fff595bc9740b83a7be2f6f14b08c5f1eec8` |
| 011 | [登录与注册页](tickets/011_fe-identity_auth-pages.md) | [r1 DONE](reviews/011_r1.md) | `80921efc77bd763a42fd4d2832ba97ecc01ca432` |
| 009 | [在线世界状态、真实地图与穿越](tickets/009_be-world_live-state-teleport.md) | [r1 DONE](reviews/009_r1.md) | `73dfd52d41d6abcdb31ed227c589dd3eef9f05d3` |
| 012 | [我的名片与用户列表页](tickets/012_fe-profile_card-directory-pages.md) | [r1 DONE](reviews/012_r1.md) | `d5a2693b2965f69ec16744782e4a45484992ffc3` |
| 010 | [WebSocket 网关与浏览器在场](tickets/010_be-realtime_ws-gateway-presence.md) | [r1 DONE](reviews/010_r1.md) | `cb10a603c2f8cf7a7857f58a5afc059b0fb70695` |
| 017 | [契约认证元数据](tickets/017_ct-auth_openapi-security-metadata.md) | [r1 DONE](reviews/017_r1.md) | `542f2727223becde4482909d03884498572ea4f5` |
| 013 | [世界页接入实时连接](tickets/013_fe-world_ws-client-pilot.md) | [r1 DONE](reviews/013_r1.md) | `19c430f24269241ea9e240ac0967afb9c927e6e2` |
| 018 | [行走速度与帧率无关](tickets/018_fe-world_frame-rate-independent-walk.md) | [r1 DONE](reviews/018_r1.md) | `3e511fde33257b0f6ecd54c05b8ebe3ba2101024` |
| 019 | [并发加固：按账号加锁](tickets/019_be-concurrency_per-account-locking.md) | [r1 DONE](reviews/019_r1.md) | `895ca04a321a3c6d7c8fdf28bfe964a1efcdbdee` |
| 021 | [稳定行走与在场回归用例](tickets/021_qa-e2e_stabilize-walk-and-presence.md) | [r1 REWORK](reviews/021_r1.md) → [r2 DONE](reviews/021_r2.md) | `93ebb00a4124bffd502876c7c7b786eda33c5857` |
| 023 | [诊断：后台世界页期间角色被移动](tickets/023_fe-world_diagnose-hidden-page-movement.md) | [r1 DONE](reviews/023_r1.md)（无产品缺陷） | `8c5f63b04cf144d34dc3d2d401351d05c3e9374a` |
| 022 | [在场用例的场景隔离](tickets/022_qa-e2e_presence-scenario-isolation.md) | [r1 DONE](reviews/022_r1.md) | `a92344b1565846e9ef7ff591d181729a0b0e4269` |
| 020 | [M2 验收：10 名玩家负载 + M1 回归](tickets/020_qa-m2_multiplayer-load-acceptance.md) | [r1 REWORK](reviews/020_r1.md) → [r2 DONE](reviews/020_r2.md) | M = `27c332e7a38010ae97a06e5e691fbb9ad2a1fb6c`（已发布为 `main` / `m2`） |
| 014 | [M1 里程碑验收](tickets/014_qa-m1_milestone-acceptance.md) | [r1 REWORK](reviews/014_r1.md) → [r2 DONE](reviews/014_r2.md) | M = `1031044d1b8125a4b3835518b52a3025b5c4c88e`（已发布为 `main` / `m1`） |
| 024 | [会话与消息链（后端核心）](tickets/024_be-chat_conversations-hash-chain.md) | [r1 REWORK](reviews/024_r1.md) → [r2 DONE](reviews/024_r2.md)（A6 按 D-018 复跑一次） | `b3e26d0f6ca222df1bafa6aca220e3b4de31b871` |
| 025 | [搭话、临时 / 永久好友、屏蔽、私聊权限与收件箱（后端）](tickets/025_be-social_friends-invitations-access.md) | [r1 DONE](reviews/025_r1.md) | `6031fedde8f211d21621133fdc170f2021d41b5b` |
| 030 | [负载用例与其他数据库套件隔离](tickets/030_qa-infra_isolate-load-tests.md) | [r1 DONE](reviews/030_r1.md)（此后复跑条款只适用于 `sbt loadTest`） | `b9572443b3126e5b2baf55c03c017e612e0fb0dd` |
| 026 | [圈的完整生命周期、圈聊权限与 MP 扣费（后端）](tickets/026_be-social_circle-lifecycle-mp.md) | r1 BLOCKED（负载超时，[D-019 / D-020](shared/decisions.md)）→ [r2 DONE](reviews/026_r2.md) | `2d2042dbeecbf230be164bcdeb510efd7872d46a`（实现 `b226eba`） |
| 027 | [好友栏、搭话与邀请、私聊窗、收件箱（前端）](tickets/027_fe-social_friends-chat-dock.md) | r1 BLOCKED（负载超时，D-020）→ [r2 DONE](reviews/027_r2.md) | `b094e958c3df79e95c2794fb4eca196a37cfa2b4`（实现 `70f0a42`） |
| 028 | [画圈、圈的渲染、圈邀请、右栏与圈聊、MP 显示（前端）](tickets/028_fe-social_circles-render-chat.md) | [r1 DONE](reviews/028_r1.md)（`loadTest` 单步复跑一次） | `ed96fa73f986747aed4713347ff44aa4fac26eb1` |
| 029 | [M3 里程碑验收：三个账号完成"绿圈 → 黄圈" + 私聊与消息链 + M0–M2 回归](tickets/029_qa-m3_milestone-acceptance.md) | [r1 DONE](reviews/029_r1.md) | M = `b5dc0ff5af223b7974444401f3b0d4b8f4579922`（已发布为 `main` / `m3`） |
| 031 | [Agent 配对、吊销与"仅人类"守卫（后端）](tickets/031_be-identity_agent-pairing.md) | [r1 DONE](reviews/031_r1.md)（`loadTest` 单步复跑一次） | `e829f255d95d55566ef58b3db782c240d4f8e774` |
| 039 | ["我的 Agent"页：配对码、配对状态与吊销（前端）](tickets/039_fe-identity_my-agent-page.md) | [r1 DONE](reviews/039_r1.md) | `7c0101c705577341c9de1ab6675cec2b81029e46` |
| 044 | [`WorldSpec.C5` 计时段之前加入不计时的预热](tickets/044_qa-infra_c5-warmup.md) | [r1 DONE](reviews/044_r1.md)（8 次冷启动全部首跑通过，最小余量 1542 ms） | `59d4b81a2b18c88599f20c7db1cac792fa084454` |
| 032 | [Agent 闸门：输入归位、托管切换、请求拦截与通知（后端）](tickets/032_be-gate_delegation-interception.md) | [r1 DONE](reviews/032_r1.md) | `7ac51b053a2fcbdd1e75168238f3728a3d7f14e0` |
| 033 | [Agent 角色生命周期：随闸门进出世界、`Controller.Agent(hp)` 与 Monitor 标签页（后端）](tickets/033_be-world_agent-avatar-lifecycle.md) | [r1 DONE](reviews/033_r1.md)（G3 断言按 D-025 改为 `Monitor`） | `0a5f2fbbb173ecc7474d5ad6c34914acb6d917a0` |
| 037 | [Agent 工具清单 `tools.json`、`agent/tools` 与端点描述审校（契约）](tickets/037_ct-tools_tools-json.md) | [r1 DONE](reviews/037_r1.md) | `a764be7df5354a3bc30b4abf5213aa130c77b5dc` |
| 034 | [`move-to`：A* 寻路、服务器 10 Hz 推进与途中遭遇（后端）](tickets/034_be-world_move-to-encounters.md) | [r1 DONE](reviews/034_r1.md) | `8e64b47e3c2ac12844f602bb331092a2de3ea72f` |
| 035 | [EventBus、`Relay` 推送与扣费后的 `Status`（后端）](tickets/035_be-realtime_event-bus-relay.md) | [r1 DONE](reviews/035_r1.md) | `7515f180938b667a6ddfe7891d9aec2b0e2f2c79` |
| 036 | [`agent/observe`：长轮询观察、视野文字画与遭遇确认（后端）](tickets/036_be-agent_observe.md) | [r1 DONE](reviews/036_r1.md) | `566f2ad8fcfc3d823ba9fa63be32629c511235f6` |
| 038 | [Agent Skill：`ahc.mjs`、SKILL.md、问卷与本地披露检查](tickets/038_agent-skill_ahc-cli-skill-md.md) | [r1 DONE](reviews/038_r1.md)（构建 `ERR_DLOPEN` 复跑一次） | `28dcabaee931d3b05a07015c1eebc5f29be164f2` |
| 040 | [托管切换、闸门横幅、Monitor 模式与 Agent 角色渲染（前端 + 网关一处补帧）](tickets/040_fe-world_delegation-monitor-gate.md) | [r1 DONE](reviews/040_r1.md)（L8 按 D-032；回归按 D-033 间隔重跑） | `e455be5ff4f6857b53b0b1c111c2c747670d0c50` |
| 042 | [限流：Agent、人类与无需登录端点（后端）](tickets/042_be-infra_rate-limiting.md) | [r1 DONE](reviews/042_r1.md)（D-034 复验） | `5fed400e2ec00926b6e1d21edf26464ac1503536` |
| 045 | [031 之后新增的墙钟断言用例归入 `Load`](tickets/045_qa-infra_tag-new-wallclock-tests.md) | [r1 DONE](reviews/045_r1.md)（E2、E12 归入；D-036） | `999ce5e743450eafc8926db55668841399074e83` |
| 041 | [`Relay` 取代轮询（前端）](tickets/041_fe-realtime_relay-replaces-polling.md) | [r1 DONE](reviews/041_r1.md)（v1.3；D-034–D-036） | `d0a914f403a8e50c415d7ff1108d24483b0eb9e3` |
| 046 | [人类请求的突发容量由 20 提高到 40（后端）](tickets/046_be-infra_human-burst-40.md) | [r1 DONE](reviews/046_r1.md)（A3 的 41 / 9 含一次真实回补） | `4864c545e9e013f1da6f08135917a9b23776865e` |
| 043 | [M4 里程碑验收](tickets/043_qa-m4_milestone-acceptance.md) | [r1 DONE](reviews/043_r1.md)（方案 A；T → T2 → T3，D-040–D-046） | M = `b7203d6e6237550e75a25cb54f7e26ac7c8e0ef1`（已发布为 `main` / `m4`） |
