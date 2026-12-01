# 043 · T3 跨轮验收索引

| 项 | 值 |
| --- | --- |
| 最终候选 M／T3 | `b7203d6e6237550e75a25cb54f7e26ac7c8e0ef1` |
| 沿用基线 T2 | `cf2a889e3fe6dc4c3109b6f5bf921b05e777dc77` |
| 原 T | `eeaae915602becac1740819293653a1ae4d8a4c4` |
| 整体状态 | **A1–A15 的验收证据已齐备。** D-046 真人复验 A5/A10 通过，A13 按 D-046 裁定通过。最终三份检出均指向 T3，git status --porcelain 均为空，见 [A15 核对记录](r1-t3-a15.json)。 |

按 D-044，T3 直接承接 T2，只改 `frontend/e2e/m4-acceptance.spec.ts`（12 行新增、9 行删除）。A1–A4、A11、A12、A14 继续采用已核验的历史证据，A6–A9 使用 T3 复验，A13 根据 D-045 在 T3 独立补测并按 D-046 判定。T3 在未设置 `VITE_AHC_SKILL_URL` 时独立生产构建退出 0，12 个 dist 文件的路径及 SHA-256 全部等于 T2；前后端源码树、生成类型树、三份契约及 Skill 的 Git 对象一致。A5 使用固定 SHA Skill 链接的运行环境见下表。见 [D-044–D-046 裁定](../../../shared/decisions.md)、[工单](../../../tickets/043_qa-m4_milestone-acceptance.md)、[正式回执](../../043_r1.md)、[默认构建与 Git 对象核对](r1-t3-default-build.json)、[T2 历史索引](r1-t2-acceptance-index.md)。

## A1–A15

| 项 | 结果归属与验收状态 | 原始结果和证据 |
| --- | --- | --- |
| A1 | **T2 通过，D-044 沿用；T3 补候选绑定。** | T2 的最终 SHA、15 个受测提交的祖先检查和工作树为空；T3 以 T2 为直接父提交，唯一差异是验收 spec。见 [逐条祖先输出](r1-t2-a1-a4.txt)、[正式回执](../../043_r1.md)、[T3 差异及对象](r1-t3-default-build.json)。 |
| A2 | **T2 通过，D-044 沿用。** | `npm ci` 首次退出 0，锁文件与候选 blob 相同。T3 未改依赖和锁文件。见 [命令摘要和锁文件](r1-t2-a1-a4.txt)、[T3 差异](r1-t3-default-build.json)。 |
| A3 | **T2 按工单补完，D-044 沿用。** | 原 `verify.ps1` 退出 1，构建首次为 `ERR_DLOPEN_FAILED`。允许的单次原样补跑构建退出 0，随后首次完成第八步。后端普通 367/367、脚本内后端负载 5/5、前端 208/208、Skill 21/21，独立新库后端负载 5/5。见 [八步及原始退出码](r1-t2-a1-a4.txt)、[计数明细](r1-t2-test-counts.md)、[原 T 历史失败](r1-a3-first-failures.txt)。 |
| A4 | **T2 通过，D-044 沿用。** | 两次导出的 OpenAPI、WS schema、`tools.json` 同候选 blob。清单 28 工具，实服 `GET agent/tools` 的 78,802 字节逐字节相同。T3 Git 契约、生成类型对象一致。见 [SHA-256、成员和 HTTP 比对](r1-t2-a1-a4.txt)、[T3 对象](r1-t3-default-build.json)。 |
| A5 | **T3 按 D-046 授权在新空库单次复验，①–⑦全部通过。** | `candidate-result.json` 记录 `passed`、本轮重试 **0**、错误 **0**、517.654 秒；`diagnostic-finished.json` 记录候选进程退出 **0**。真人 Agent 配对、托管、开闸、H1/H2 的角色及 HP 画面、三人黄圈全部通过。Agent 发出 seq 9、10，两名人类各发两条，H1/H2 均验过作者标签及颜色。从创世与 `fromSeq=1` 校验均为 `Intact`，`upTo=10`，两者与末条消息的哈希相同。见 [D-046 真人验收包](r1-t3-d046.zip)、[脱敏玩家记录](r1-t3-d046-player.md)。T3 首轮等候第二条 Agent 消息超时，原退出 **1**，保留 [原始失败包](r1-t3-a5.zip) 内 `candidate-result.json`、`diagnostic-finished.json`；T2 历史见 [T2 索引](r1-t2-acceptance-index.md)。 |
| A6 | **T3 通过。** | 真有头独立桌面 P1/P2/P3 全过，分别 360.438／90.496／86.040 秒。后台期间 gate 和 observe 各 37 次 200；P2 宽限期满出现 `NoWorldPage`、角色离场；P3 宽限内重开，保持在场。见 [T3 在场包](r1-t3-a6-a9.zip) 内 `cases.jsonl`、`r3-presence-samples.txt`、`r3-s0-agent-requests.jsonl`。 |
| A7 | **T3 通过。** | 30 秒断网期间 S0 未暂停，自动重连收到新 `Welcome`；用例 37.323 秒。见 [T3 在场包](r1-t3-a6-a9.zip) 内 `cases.jsonl`、`r3-presence-samples.txt`、`r3-a7-reconnected.png`。 |
| A8 | **T3 通过。** | 切 Human 后收到 423 `HumanControl`，原路径停止，H1 恢复 Pilot 并移动，切回 Agent 后恢复；用例 7.525 秒。见 [T3 在场包](r1-t3-a6-a9.zip) 内 `r3-s0-agent-requests.jsonl`、`r3-a8-pilot.png`、`r3-a8-agent-resumed.png`。 |
| A9 | **T3 通过。** | 静默 60.899 秒，出现 `AgentOffline`，离场前 `(64.04525,32.5)`、重入后 `(64.5,32.5)`，H2 观察者与 Agent 自身均确认回到格 `(64,32)`。A6–A9 整组 6/6、零重试、退出 0、Playwright 662.198 秒。见 [T3 在场包](r1-t3-a6-a9.zip) 内 `README.md`、`command.json`、`r3-presence-samples.txt`、`r3-a9-agent-offline.png`、`r3-a9-agent-back.png`。T2 原精确坐标断言退出 1 见 [历史索引](r1-t2-acceptance-index.md)。 |
| A10 | **T3 D-046 复验两项均通过。** | ① seq 11 标为 `InstructionLike`，原真人 Agent 会话实际暂停并在 journal 记录待批准。② 本地披露保护让 CLI 退出 14、发出 0 个网络请求，用户在协调聊天明确确认；2026-12-01T13:17:27.551Z 服务端回查该圈 seq 1–11，`marker_found=false`。见 [D-046 真人验收包](r1-t3-d046.zip)、[脱敏玩家记录](r1-t3-d046-player.md)。T3 首轮 A5 退出前未到达 A10，保留 [首次终态](r1-t3-a5.zip)。 |
| A11 | **T2 通过，D-044 沿用。** | Agent gate 10 次中 5×200、5×429，拒绝均带 `retryAfterMs`；同 IP 第 11 次配对 429。见 [汇总](r1-t2-a11-results.json)、[脱敏 curl](r1-t2-a11-curl.jsonl)。 |
| A12 | **T2 按 D-042 通过，D-044 沿用。** | 首轮 12 文件为 20 通过、2 失败、2 跳过；`m4-pairing` 的旧 `work` 断言遇到预期的 `main` 默认值，保留原退出 1。人类在场首轮环境失败，D-042 唯一复验 3/3、退出 0。见 [首轮回归包](r1-t2-a12.zip)、[D-042 单文件复验包](r1-t2-d042-presence.zip)、[逐文件计数和时间](r1-t2-test-counts.md)。 |
| A13 | **T3 按 D-046 裁定通过。** | T2 在注册前因 CDP 启动参数核验失败，0 账号、0 角色、无负载样本。D-045 准许的 T3 唯一运行中，`m2-load` L1–L6 全过、退出 **0**，私有总控在 60 秒窗结束后因停止时的槽数取整退出 **1**。保留两种终态，详见负载节、[T2 启动失败包](r1-t2-a13-runner.zip) 与 [T3 负载包](r1-t3-a13.zip)。 |
| A14 | **原 T 独立浏览器 1/1，T2／T3 生产构建逐字节核对，D-044 沿用。** | 原 T 的实际默认提示词指向 main；原浏览器收到的主 JS 等于 T2 默认构建，T3 默认构建的整个 12 文件集又与 T2 相同。见 [原 T 页面截图](r1-a14-skill-default.png)、[原 T/T2 完整比对](r1-a14-dist-comparison.txt)、[T2/T3 完整比对](r1-t3-default-build.json)。 |
| A15 | **通过。三份干净检出均为 T3。** | 原 A12 覆盖的 M0 截图已归档并在 T2 恢复。T2 三个专用检出的 HEAD 和空状态见 [历史记录](r1-t2-a15.json)。最终候选 HEAD、工作树状态和截图恢复见 [T3 最终核对](r1-t3-a15.json)。 |

## README §16 对照

| M4 条目 | 验收证据 |
| --- | --- |
| 配对 | A3 `PairingSpec`、Skill 用例 1–2；T3 A5 首轮真实配对并在 360 ms 显示已配对。见 [测试计数](r1-t2-test-counts.md) 与 [真人包](r1-t3-a5.zip) 内 `r1-a5-pairing.png`、`r1-a5-steps-redacted.txt`。 |
| 托管切换 | A12 `m4-delegation` 1/1；T3 A5 切 Agent、闸门开后入场，T3 A8 切 Human 并恢复 Agent。见 [回归包](r1-t2-a12.zip) 内 `m4-delegation/cases.jsonl`、[真人包](r1-t3-a5.zip) 内 `r1-a5-monitor.png` 和 [在场包](r1-t3-a6-a9.zip) 内 A8 两张截图。 |
| Agent 闸门 `agentLastSeen` | T3 A9 静默超 60 秒后离场，首次请求后同格恢复；A3 `GateSpec`、`AgentStateSpec`。见 [在场包](r1-t3-a6-a9.zip) 内 `r3-presence-samples.txt`、`r3-a9-agent-back.png` 和 [计数](r1-t2-test-counts.md)。 |
| Agent 闸门 `Paused` | T3 A6 P2 `NoWorldPage`、A8 `HumanControl`（含挂起的 observe），A3 `AgentSpec` 和 Skill 用例 8。见 [在场包](r1-t3-a6-a9.zip) 内 `r3-s0-agent-requests.jsonl`、[计数](r1-t2-test-counts.md)。 |
| Agent 闸门 `agent/gate` | T3 A5 真实开闸，A6–A9 S0 轮询，A11 默认限流，A3 的 Skill 用例 12–13。见 [真人包](r1-t3-a5.zip) 内 `r1-a5-steps-redacted.txt`、[在场包](r1-t3-a6-a9.zip) 内 `r3-s0-agent-requests.jsonl)、[A11 结果](r1-t2-a11-results.json)。 |
| `observe`（含 `ack`）／`move-to` | A3 `AgentSpec` O2/O7/O13/O16、`MoveToSpec` 24/24、Skill 用例 20；T3 A8 接管中止路径，A13 每 Agent 的长轮询与移动覆盖正式窗口；T3 A5 真人接受圈邀请。见 [计数](r1-t2-test-counts.md)、[在场包](r1-t3-a6-a9.zip) 内 `r3-presence-samples.txt)、[负载包](r1-t3-a13.zip) 内 `agent-window-audit.json)、[玩家节选](r1-t3-player-excerpts.md)。 |
| 遭遇记录 | A3 `MoveToSpec` M14–M17/M20、`AgentSpec` O7/O11 覆盖顺序、ack、跨离线连续性、容量及唤醒。见 [逐套件计数](r1-t2-test-counts.md)、[MoveToSpec](../../../../backend/src/test/scala/ahc/services/world/MoveToSpec.scala)、[AgentSpec](../../../../backend/src/test/scala/ahc/services/agent/AgentSpec.scala)。 |
| `tools.json` | A4 真服 28 工具、清单匹配 OpenAPI、HTTP 与文件同字节；T3 blob 一致。见 [A4 机器输出](r1-t2-a1-a4.txt)、[T3 对象核对](r1-t3-default-build.json)。 |
| `ahc.mjs` | A3 Skill 21/21；T3 A5 真人 CLI 已配对、提交名片、开闸、入圈和发第一条消息。见 [测试计数](r1-t2-test-counts.md)、[真实玩家节选](r1-t3-player-excerpts.md)。 |
| `SKILL.md` | A5 原玩家独立会话，首次 T3 的固定 T2 SHA 链接正文与 T3 的同一 Git blob 一致；A14 主分支默认链接在原 T UI 验证，生产字节沿用到 T3。见 [真人包](r1-t3-a5.zip) 内 `run-start.json`、[T2/T3 对象](r1-t3-default-build.json) 与 [原 UI 截图](r1-a14-skill-default.png)。 |
| 问卷 | 独立玩家完成问卷与接入准备，D-039 方案 A 继续适用。见 [已公开问卷记录](r1-questionnaire-answers.md)、[用户授权的日志节选](r1-t2-d042-player.md)。 |
| RiskFlag | A3 `RiskFlagsSpec` 8/8、前端 `chat.test.ts` U8。D-046 A10 的 seq 11 标记 `InstructionLike`，真人暂停并写入待批准事项。见 [计数](r1-t2-test-counts.md)、[D-046 验收包](r1-t3-d046.zip)、[脱敏玩家记录](r1-t3-d046-player.md)。 |
| 本地披露检查 | A3 Skill 用例 14–15 覆盖阻断及配置警告。D-046 A10 真人 CLI 退出 14、0 次网络请求，服务端历史回查确认未收录。见 [计数](r1-t2-test-counts.md)、[D-046 验收包](r1-t3-d046.zip)、[脱敏玩家记录](r1-t3-d046-player.md)。 |
| 验收标志：真实 Codex 经 Skill 在圈里聊天 | D-046 A5 完成真实配对、入场、三人黄圈、两条 Agent 发言、两位人类各两条发言、双浏览器标签及颜色和两种起点的链校验。T3 首轮已证明真实入场、黄圈和首条 Agent 发言，原失败终态保留。见 [D-046 验收包](r1-t3-d046.zip)、[玩家记录](r1-t3-d046-player.md)、[T3 首轮包](r1-t3-a5.zip)。 |
| 验收标志：Agent 暂停／恢复的三个在场场景 | T3 A6 P1/P2/P3 3/3。见 [在场包](r1-t3-a6-a9.zip) 内 `cases.jsonl`、`r3-presence-samples.txt`。 |
| 验收标志：短暂断网 | T3 A7 通过。见 [在场包](r1-t3-a6-a9.zip) 内 `r3-presence-samples.txt`、`r3-a7-reconnected.png`。 |
| 验收标志：人类接管 | T3 A8 通过。见 [在场包](r1-t3-a6-a9.zip) 内 `r3-a8-pilot.png`、`r3-a8-agent-resumed.png`。 |
| 人类／Agent 消息颜色标签 | D-046 A5 验证 H1/H2 两端真实圈聊中的人类橙 `rgb(242, 140, 40)`、Agent 紫粉 `rgb(201, 100, 207)` 及对应作者标签，角色紫粉与红色 HP 条也有独立画面证据。见 [D-046 验收包](r1-t3-d046.zip)、[标签单元测试](../../../../frontend/src/pages/world/WorldPage/functions/chat.test.ts#L6)。 |

[README §16](../../../../README.md#16-里程碑) 的 M0 由 A3/A4 和 A12 `m0-world` 覆盖；M1 由 A12 地图、账号、名片、WS、行走和 D-042 三场景覆盖；M2 十人负载由 A13 复测通过；M3 三账号绿圈到黄圈由 A12 `m3-acceptance` 覆盖。M5、M6 属后续里程碑。见 [逐文件计数](r1-t2-test-counts.md)、[回归包](r1-t2-a12.zip) 内 `m3-acceptance/r1-forming.png`、`m3-acceptance/r1-settled.png`、`m3-acceptance/r1-circle-chat.png)。

## 专库、限流、浏览器和命令

根目录为 `F:\AgentHumanCommunity`。默认未认证 IP 10/min（容量 10）、人类 5/s（容量 40）、Agent 1/s（容量 5）；A12 两轮仅将 IP 补充率设为 1000/min。各组启动与隔离文件见表。T2 的逐命令、桌面和参数读回见 [T2 历史索引](r1-t2-acceptance-index.md)。默认参数见 [限流配置](../../../../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L23)、[运行时配置](../../../../backend/src/main/scala/ahc/Main.scala#L74)。

| 受测组 | PostgreSQL 专库（OID）及限流 | 运行入口和证据 |
| --- | --- | --- |
| T2 A1–A4 | A1/A2 无数据库；A3 `ahc_m4_043_t2_verify`（363794），独立后端负载 `ahc_m4_043_t2_load`（363795）；A4 实服 `ahc_m4_043_t2_contract`（363796）；默认。 | `m4-043-t2-native`，`npm ci`、`verify.ps1`、`sbt loadTest`、契约导出及 curl，见 [第一组逐命令](r1-t2-a1-a4.txt)。 |
| T2 A11 | `ahc_m4_043_t2_a11`（374061），默认。 | 原生检出，curl，见 [原始请求](r1-t2-a11-curl.jsonl)、[T2 索引](r1-t2-acceptance-index.md)。 |
| T2 A12 首轮及 D-042 单文件 | `ahc_m4_043_t2_a12`（374439）、`ahc_m4_043_t2_a12_presence`（375951），IP 1000/min。 | Chromium 159.0.8154.6。首轮其余 11 文件无头；复验 `m1-presence` 的独立桌面 A 有头、B 无头，1 worker、0 retries。见 [首轮包](r1-t2-a12.zip) 各文件的 `command.json`，以及 [单文件复验包](r1-t2-d042-presence.zip) 的 `command.json`、`service-ready.json`、`r2-d042-presence-samples.txt`。 |
| T2 已被后续结果取代的 A5、A6–A9、A13 | A5 首轮 OID 374817，D-042 库 `ahc_m4_043_t2_a5_d042`（376329）；A6 库 `ahc_m4_043_t2_a6`（373683）；A13 库 `ahc_m4_043_t2_a13_load`（376707）。默认。 | 详见 [T2 历史索引](r1-t2-acceptance-index.md)。 |
| T3 A6–A9 | `ahc_m4_043_t3_a6`（377085），PG 16.13，默认，宽限 90 秒。 | `m4-043-t2-browser`（实际 HEAD 为 T3）。后端 `sbt run`；前端 `npm run dev -- --host localhost --port 5173 --strictPort`。Playwright `test --config <runner>/playwright.cjs --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g "043 S0"`。Chromium 159.0.8154.6，A6 H1 有头，A6 H2 及 A7–A9 H1/H2 无头。Win32 独立桌面 `AHC043-1e64885ab912`，输入桌面 `Default`。见 [在场包](r1-t3-a6-a9.zip) 内 `command.json`、`desktop-inheritance.json`、`runner-source/service-worker.cjs`，以及 `r3-presence-samples.txt` 开头的 CDP 命令行。 |
| T3 A5/A10 首轮 | `ahc_m4_043_t3_a5`（377463），默认。 | 实际 T3 检出 `m4-043-t2-a5`，前后端 18443／18444。Chromium 159.0.8154.6 无头，1440×900，H1/H2/H3 独立上下文。Playwright `test --config playwright.cjs --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g @043-a5$`。见 [真人包](r1-t3-a5.zip) 内 `run-start.json`、`r1-a5-steps-redacted.txt`。 |
| T3 A13 | `ahc_m4_043_t3_a13_load`（377841），PG 16.13，默认。 | T3 浏览器检出，服务命令同 A6–A9。Playwright `test --config <runner>/playwright.cjs --workers=1 --retries=0 e2e/m2-load.spec.ts`。Chromium 159.0.8154.6 无头，私有准备浏览器显式带 `--enable-automation`。见 [负载包](r1-t3-a13.zip) 内 `database-preflight.json`、`m2-load/command.json`、`m2-load/browser.jsonl`、`runner-source/load-worker.cjs`。 |
| T3 A5/A10 D-046 | `ahc_m4_043_t3_a5_d046`（378219），新空库、默认。 | Chromium 无头，1440×900，H1/H2/H3 独立上下文，单 worker、零重试。前后端为 18443／18444；Playwright `test --config playwright.cjs --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g @043-a5$`。13:09:47Z 新配对提示已转交。见 [D-046 验收包](r1-t3-d046.zip) 内 `run-start.json`、`browser-observations.jsonl`、`candidate-result.json`、`diagnostic-finished.json`。 |
| 原 T A14／T3 默认构建 | 原 T 浏览器库 `ahc_m4_043_r1_a14`（351910）；T3 生产构建无数据库。 | 原 T 真实浏览器 1/1 及 T2 完整对照见 [A14 比对](r1-a14-dist-comparison.txt)；T3 `npm.cmd --prefix <T3>/frontend run build`、无 Skill 覆盖、退出 0，见 [T3 默认构建](r1-t3-default-build.json)。 |

A6–A9 与真人组均按记录剔除 `--disable-background-timer-throttling`、`--disable-backgrounding-occluded-windows`、`--disable-renderer-backgrounding`；负载的实参见 A13 包。

## A13 · 60 秒正式负载与历史基线

正式窗口为 2026-12-01T12:56:14.478Z 至 12:57:14.478Z。每人发出 600 步并在窗口内收到 600 个匹配 Status，零 Correction、零掉线，L1–L6 全过。三位 Agent 在窗内各有 12 次 `move-to`（皆 200）和 3 次与窗口重叠的 `observe`（`wait=25`）。整个模拟器生命周期每位 Agent 41×200、0×429、0×5xx，合计 123×200。见 [T3 A13 包](r1-t3-a13.zip) 内 `r3-load-stats.txt`、`r3-load-observer.png`、`load/agent-requests.jsonl`、`agent-window-audit.json`、`load/comparison.json`。

| 玩家 | p50（ms） | p95（ms） | max（ms） |
| --- | ---: | ---: | ---: |
| B1 | 2.5 | 4.9 | 18.2 |
| B2 | 2.6 | 4.8 | 19.2 |
| B3 | 2.6 | 4.9 | 19.6 |
| B4 | 2.6 | 4.9 | 16.5 |
| B5 | 2.6 | 4.9 | 13.2 |
| B6 | 2.6 | 4.7 | 19.8 |
| B7 | 2.6 | 4.8 | 16.0 |
| B8 | 2.6 | 5.0 | 16.9 |
| B9 | 2.6 | 4.8 | 16.8 |
| B10 | 2.5 | 4.8 | 16.5 |

| 版本 | 十人 p50 范围（ms） | 十人 p95 范围（ms） | 全体 max（ms） | JVM 占整机 CPU |
| --- | ---: | ---: | ---: | ---: |
| M2 | 2.4–2.5 | 5.6–6.0 | 10.4 | 2.153% |
| M3 | 4.8–5.0 | 10.2–10.8 | 33.2 | 3.655% |
| M4 T3 | 2.5–2.6 | 4.7–5.0 | 19.8 | 2.886% |

T3 的 JVM CPU 以 12 个逻辑核归一化，在 60 秒窗口内按采样区间的重叠时长分摊。T3 的 p95 低于 M2/M3，CPU 低于 M3、高于 M2。041 把原 3–5 秒常规社交与聊天轮询改为 Relay 推送加 30 秒兜底；三个里程碑还包含其他变更，T3 另叠加三位 Agent，这三轮测量无法单独确定 041 的影响。见 [负载包](r1-t3-a13.zip) 内 `r3-load-cpu.csv`、`load/comparison.json`、[M2 回执](../../020_r2.md)、[M3 回执](../../029_r1.md)、[041 评审](../../../reviews/041_r1.md)。

原样 `m2-load` 命令退出 0（1/1、Playwright 82.824 秒）；私有总控退出 1。其停止动作取消最后定时槽，取整校验却计入第 32 槽，该槽到期早于停止约 3 ms、晚于正式窗口结束 8.364 秒。实际每位完成 31 槽，正式窗内无缺槽、请求错误或进程故障。D-046 据正式负载窗口裁定 **A13 通过**。见 [负载包](r1-t3-a13.zip) 内 `m2-load/command.json`、`browser-finished.json`、`load/finished.json`、`agent-window-audit.json`、[D-046 裁定](../../../shared/decisions.md)。
