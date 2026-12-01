# 043 · T2 历史验收证据索引

受测候选 **T2** 为 `cf2a889e3fe6dc4c3109b6f5bf921b05e777dc77`，原候选 **T** 为 `eeaae915602becac1740819293653a1ae4d8a4c4`。**T2 收尾时的状态为 BLOCKED**。D-042 允许的真人场景复验在第③步因 H2 像素探针取错位置退出 1。双方浏览器的角色及 HP 有实测，入圈、圈聊、链校验及 A10 未执行。A13 唯一运行停在浏览器启动参数核对，尚无负载指标。A15 三份检出均为 T2 且状态为空。A12 人类在场单文件复验 3/3。见 [工单验收规格](../../../tickets/043_qa-m4_milestone-acceptance.md#6-验收)、[043 回执](../../043_r1.md)、[D-039–D-043](../../../shared/decisions.md)。

## A1–A15

| 项 | 结果、命令终态与证据 |
| --- | --- |
| A1 | T2 的 HEAD 与候选一致，工作树状态输出为空。15 个受测提交、`origin/main`、M3 基线和原 T 的祖先检查均退出 0，T2 位于验收时的 `origin/work`。见 [完整 SHA 与命令输出](r1-t2-a1-a4.txt)。 |
| A2 | `frontend` 的 `npm ci` 首次退出 0，42.512 秒，锁文件和候选 blob 一致。见 [命令、摘要与锁文件校验](r1-t2-a1-a4.txt)。 |
| A3 | 原八步 `verify.ps1` 318.605 秒、退出 1。前六步通过，后端普通 367/367、脚本内后端负载 5/5、前端 208/208。第七步因 `ERR_DLOPEN_FAILED` 退出 1；按工单允许原样补跑一次，9.596 秒、退出 0。随后首次执行第八步，Skill 21/21、退出 0。D-040 独立空库后端负载另得 5/5、退出 0。原 T 的 R18、M4、C5 失败记录保留，T2 对应检查通过。见 [逐步退出码](r1-t2-a1-a4.txt)、[逐文件及用例计数](r1-t2-test-counts.md)、[原始计数](r1-t2-suite-counts.txt)、[原 T 首跑失败](r1-a3-first-failures.txt)。 |
| A4 | A3 导出和独立重复导出的 3 份产物均与 T2 blob 逐字节相同。`tools.json` 的 28 个成员与 OpenAPI Agent 工具操作集合一致，工单指定的 8 个端点均排除。实际 `GET agent/tools` 返回 200、78,802 字节，和清单逐字节相同。见 [SHA-256、成员清单和字节比对](r1-t2-a1-a4.txt)。 |
| A5 | **BLOCKED，待 Claude 裁定。** 方案 A 由用户在独立桌面 Codex 会话操作。T2 首轮配对后 1.297 秒 H1 显示已配对，上传名片、切托管、开闸后止于 H1 画面检查，退出 1。D-042 限定复验配对后 2.440 秒显示已配对，托管 200、闸门开放，H1/H2 的 Agent 和 HP=100 DOM 均符合，H1 像素通过，H2 截图上的红色血条、紫粉角色实际正确。H2 探针用传送前 WS self 位置求相机，9 次对着地面取色，命令退出 1，止于第③步。第④–⑦步未执行。复验服务端记录配对、写名片和读闸门各一次成功，两条认证 Agent 请求来自同一凭证；用户会话也确认配对、名片和开闸。使用的 Skill 固定 SHA 文件与当时 origin/work 及 T2 blob 均逐字节相同。见 [复验脱敏请求与 Skill 摘要](r1-t2-d042-agent-requests.json)、[T2 首轮时间线](r1-t2-a5-steps.txt)、[首轮脱敏请求](r1-t2-a5-requests.json)、[复验时间线](r1-t2-d042-a5-steps.txt)、[复验 H2 画面](r1-t2-d042-h2-world.png)、[诊断包](r1-t2-d042-a5.zip) 中的 `check-order.jsonl`、`browser-observations.jsonl`、`diagnostic-finished.json`。 |
| A6 | T2 P1–P3 各通过。后台 ≥6 分钟 S0 始终可调用，关闭最后一页后 90 秒宽限内仍可请求，期满 `observe` 与 `chat.send` 均为 423 `NoWorldPage` 且角色离场，宽限内重开则 Agent 未暂停、角色未离场。见 [A6–A9 包](r1-t2-a6-a9.zip) 中的 `cases.jsonl`、`r2-presence-samples.txt`、`r2-s0-agent-requests.jsonl`、`r2-a6-p1-h2.png`、`r2-a6-p2-grace.png`、`r2-a6-p2-absent.png`、`r2-a6-p3-reopened.png`。 |
| A7 | T2 通过。H1 CDP 离线约 30 秒，S0 未收到 `Paused`；页面自动重连并收到新 `Welcome`。见 [A6–A9 包](r1-t2-a6-a9.zip) 中的 `r2-presence-samples.txt`（A7 WS/重连记录）、`r2-s0-agent-requests.jsonl`、`r2-a7-reconnected.png`。 |
| A8 | T2 通过。切回 Human 后 Agent 的下一请求及挂起 `observe` 得到 423 `HumanControl`，H2 观察到路径作废、角色停止；H1 Pilot 可 WASD，切回 Agent 后恢复。见 [A6–A9 包](r1-t2-a6-a9.zip) 中的 `r2-presence-samples.txt`、`r2-s0-agent-requests.jsonl`、`r2-a8-pilot.png`、`r2-a8-agent-resumed.png`。 |
| A9 | **按 D-041 同格标准通过。** 静默 60.987 秒，出现 `AgentOffline`，角色离场并在后续请求时重入。离场前 `(64.09925…,32.5)` 和重入后 `(64.5,32.5)` 均属持久化格 `(64,32)`。原精确坐标断言失败，A6–A9 合跑保留 5 通过、1 失败、退出 1。见 [A6–A9 包](r1-t2-a6-a9.zip) 中的 `a9-persistence-check.json`、`r2-a9-agent-offline.png`、`playwright-summary.txt` 和 [D-041](../../../shared/decisions.md)。 |
| A10 | **待验收。** T2 两轮真人场景均未到圈聊。缺该圈的 `InstructionLike` 实测、待批准 journal、真人 CLI 拒绝披露退出 14 和服务器 `chat/history` 无该消息的证明。后端 `RiskFlagsSpec` 和 CLI 本地披露用例已通过。见 [真人复验现场](r1-t2-d042-a5-steps.txt)、[自动测试计数](r1-t2-test-counts.md)。 |
| A11 | T2 通过。同一 Agent 在 102.631 ms 发出 10 次 gate，5×200、5×429，429 的 `retryAfterMs` 为 958–996；同一 IP 在 771.302 ms 发出 11 次配对，第 11 次 429，`retryAfterMs=5235`。见 [汇总](r1-t2-a11-results.json)、[逐请求脱敏 curl 记录](r1-t2-a11-curl.jsonl)。 |
| A12 | **回归结果按 D-042 确认。** T2 首轮 12 文件启动，20 通过、2 失败、2 跳过。旧 `m4-pairing` 断言期待 `work`，实际默认 `main` 是预期变更，原退出 1 保留。首轮 `m1-presence` 私有运行器误使 B 有头，在 beforeAll 失败，后两项跳过，保留退出 1。D-042 只复验 `m1-presence` 一次，3/3、0 重试、退出 0。P1 有 37 次真实后台样本；P2 在关页后 90.584 秒首次观察到离场；P3 于 30.017 秒重开，角色保持在 `(62,35)`。见 [首轮包](r1-t2-a12.zip) 的 `specs.jsonl`、`m4-pairing/playwright-failure-excerpt.txt`、`m1-presence/command.json`，以及 [限定复验包](r1-t2-d042-presence.zip) 的 `command.json`、`cases.jsonl`、`r2-d042-presence-samples.txt` 和 [逐文件计数](r1-t2-test-counts.md)。 |
| A13 | **唯一正式尝试止于启动阶段，待 Claude 裁定。** Chromium 未带 `--enable-automation`，`Browser.getBrowserCommandLine` 被 CDP 拒绝。正式 Playwright 用例未到达，停服后只读核对账号与角色均为 0。10 人负载、S1–S3、L1–L6、时延、CPU 和 429／5xx 均未产生样本。见 [A13 包](r1-t2-a13-runner.zip) 内 `load/finished.json`、`browser-finished.json`、`database-postflight.json`、`load/comparison.json` 和 [回执](../../043_r1.md#a13-首次启动与-a15-收尾)。 |
| A14 | **原 T 实测 1/1。** `VITE_AHC_SKILL_URL` 未设置，实际页面提示词使用 `main` 的原始 Skill 链接，浏览器收到的主 JS 与构建文件同字节。T→T2 的 `frontend/` 源文件无差异；两次独立生产构建的 12 个 dist 文件逐个 SHA-256 相同。独立 A14 浏览器命令属于原 T，T2 的 A12 旧配对用例另观测到 `main`。见 [原 T 截图](r1-a14-skill-default.png)、[原 T 命令结果与 T2 完整产物比较](r1-a14-dist-comparison.txt)。 |
| A15 | A12 首轮两张 M0 图已归档并恢复其原路径。停服后分别在原生、浏览器、真人三份检出运行 `git --no-optional-locks rev-parse HEAD` 和 `git --no-optional-locks status --porcelain`，均为 T2、退出 0、状态输出为空。见 [A12 首轮包](r1-t2-a12.zip) 的 `m0-images.jsonl`、`browser-finished.json`，以及 [停服后独立检出状态](r1-t2-a15.json)。 |

A5 D-042 的 H2 画面中，正确的整屏坐标 `(468,420)` 为血条红 `(224,90,71)`，`(468,450)` 为角色紫粉 `(201,100,207)`。探针在 `(708,276)` 和 `(708,306)` 只采到地面 `(232,216,168)`。H2 从 `(61.5,35.5)` 传送至 `(66.5,32.5)`，画布已使用 HTTP 返回的坐标，探针仍读取传送前的 WS self。误差为右 240 px、上 144 px，每格 48 px。见 [取样实现](../../../../frontend/e2e/m4-acceptance.spec.ts#L268)、[H2 原始画面裁剪](r1-t2-d042-h2-world.png) 与 [诊断包](r1-t2-d042-a5.zip) 内的 `browser-observations.jsonl`。

## README §16 逐条对照

| M4 条目 | 验收编号与可核查证据 |
| --- | --- |
| 配对 | A3 `PairingSpec` 及 Skill 用例 1–2；A5 原样交接提示，T2 真人首轮与复验的 UI 延迟均在 10 秒内。见 [计数](r1-t2-test-counts.md) 和 [复验时间线](r1-t2-d042-a5-steps.txt)。 |
| 托管切换 | A5 H1 进入 Monitor，先见 `AgentOffline`，后开闸；A8 切回 Human 后再切 Agent；A12 `m4-delegation` 1/1。见 [托管截图](r1-t2-a5-monitor.png)、[A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-a8-pilot.png` 及 [A12 包](r1-t2-a12.zip) 内 `m4-delegation/cases.jsonl`。 |
| Agent 闸门 `agentLastSeen` | A9 S0 静默超 60 秒、离场、下次请求重入；A3 `GateSpec`、`AgentStateSpec`。见 [A6–A9 包](r1-t2-a6-a9.zip) 的 `r2-presence-samples.txt`、`a9-persistence-check.json` 与 [测试计数](r1-t2-test-counts.md)。 |
| Agent 闸门 `Paused` 拦截 | A6 P2 的 `NoWorldPage`、A8 的 `HumanControl`（含挂起 observe）；A3 `AgentSpec` 与 Skill 用例 8。见 [A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-s0-agent-requests.jsonl`、[测试计数](r1-t2-test-counts.md)。 |
| Agent 闸门 `agent/gate` | A5 gate 开放，A6–A9 S0 以 gate 作观测，A11 验证默认限流，A3 Skill 用例 12–13 验证 wait-gate。见 [A5 复验时间线](r1-t2-d042-a5-steps.txt)、[A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-s0-agent-requests.jsonl` 和 [A11 结果](r1-t2-a11-results.json)。 |
| `observe` 与 `ack` | A3 `AgentSpec` O2/O7/O13/O16 与 Skill 用例 20 覆盖拒绝、顺序、幂等、等待和 ack；A6/A8 有实服 observe；A5 用 observe 收圈邀请待验收。见 [计数](r1-t2-test-counts.md)、[A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-s0-agent-requests.jsonl`。 |
| `move-to` | A3 `MoveToSpec` 24/24；A8 接管使路径作废；A13 三 Agent 并发移动待验收。见 [计数](r1-t2-test-counts.md)、[A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-presence-samples.txt`。 |
| 遭遇记录 | A3 `MoveToSpec` M14–M17/M20、`AgentSpec` O7/O11 覆盖遭遇顺序、ack、跨离线连续性、容量和唤醒。见 [测试计数](r1-t2-test-counts.md)、[后端测试源](../../../../backend/src/test/scala/ahc/services/world/MoveToSpec.scala)、[Agent 测试源](../../../../backend/src/test/scala/ahc/services/agent/AgentSpec.scala)。 |
| `tools.json` | A4 28 个成员符合 OpenAPI，导出与真实 HTTP 均逐字节核对；A3 `ContractToolsSpec` 10/10。见 [命令与成员明细](r1-t2-a1-a4.txt) 和 [计数](r1-t2-test-counts.md)。 |
| `ahc.mjs` | A3 Skill 21/21；A5 真人会话已实际配对、提交名片、访问 gate，圈聊部分未到。见 [计数](r1-t2-test-counts.md) 和 [首轮脱敏请求](r1-t2-a5-requests.json)。 |
| `SKILL.md` | A5 采用 D-039 方案 A，用户独立完成接入准备，复验使用 T2 SHA 固定的 Skill 原始链接，与当时 origin/work 及候选 blob 逐字节相同；A14 原 T 的页面默认链接实测加 T2 构建对照。见 [D-042 A5 包](r1-t2-d042-a5.zip) 的 `run-start.json`、[SHA 与请求归属](r1-t2-d042-agent-requests.json)、[A14 比对](r1-a14-dist-comparison.txt)。 |
| 问卷 | A5 用户会话独立完成，执行侧记录就绪与原样交接。见 [问卷公开记录](r1-questionnaire-answers.md) 和 [043 回执](../../043_r1.md)。 |
| RiskFlag | A3 `RiskFlagsSpec` 8/8，前端 `chat.test.ts` U8 覆盖标签映射；A10 真实圈会话的标记及暂停交接待验收。见 [计数](r1-t2-test-counts.md)。 |
| 本地披露检查 | A3 Skill 用例 14–15 覆盖本地内容阻断及配置例外提示；A10 真人场景的退出 14、服务端无记录待验收。见 [计数](r1-t2-test-counts.md)。 |
| 验收标志：真实 Codex 经 Skill 入场并与人类圈聊 | A5 复验已核实真实配对、开闸及两端 Agent 角色、HP 画面。H2 取样断言仍失败，第④–⑦步的黄圈、互发消息及链校验待验收。见 [复验时间线](r1-t2-d042-a5-steps.txt)、[H2 世界截图](r1-t2-d042-h2-world.png)。 |
| 验收标志：Agent 暂停／恢复的三个在场场景 | A6 P1–P3 通过。A12 的三项人类在场回归由 D-042 单文件复验另得 3/3。见 [A6–A9 包](r1-t2-a6-a9.zip) 内 `cases.jsonl` 和 [A12 复验包](r1-t2-d042-presence.zip) 内 `cases.jsonl`。 |
| 验收标志：短暂断网 | A7 通过。见 [A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-presence-samples.txt`、`r2-a7-reconnected.png`。 |
| 验收标志：人类接管 | A8 通过。见 [A6–A9 包](r1-t2-a6-a9.zip) 内 `r2-presence-samples.txt`、`r2-a8-pilot.png`、`r2-a8-agent-resumed.png`。 |
| 人类／Agent 消息标签和颜色 | A3 `chat.test.ts` U7 验证作者、标签和颜色；A5 两个人类浏览器的圈聊消息逐条检查待验收，人类应为 `rgb(242,140,40)`、Agent 应为 `rgb(201,100,207)`。复验截图中的角色紫粉与红色 HP 属于第③步画面证据。见 [计数](r1-t2-test-counts.md)、[标签单元测试](../../../../frontend/src/pages/world/WorldPage/functions/chat.test.ts#L6)。 |

[README §16](../../../../README.md#16-里程碑) 的 M0 由 A3、A4 和 A12 `m0-world` 提供契约、迁移、地图、测试向量与浏览器回归证据；M1 由 A12 地图、账号、名片、WS、走路和 D-042 在场复验证明；M2 正式复测为 A13，仍缺结果；M3 由 A12 `m3-friends`、`m3-circles`、`m3-acceptance` 各 1/1 及回归包 `m3-acceptance/r1-forming.png`、`r1-settled.png`、`r1-circle-chat.png` 证明。M5、M6 属后续里程碑。[计数](r1-t2-test-counts.md) · [首轮回归包](r1-t2-a12.zip) · [人类在场复验包](r1-t2-d042-presence.zip)。

## 工作树、数据库、限流与启动命令

执行根目录为 `F:\AgentHumanCommunity`，候选工作树位于 `.scratch/codex/`。默认限流为未认证 IP 每分钟 10（容量 10）、人类每秒 5（容量 40）、Agent 每秒 1（容量 5）。A12 使用 `AHC_RATE_UNAUTH_PER_MIN=1000`，其余两类限流不变。见 [默认限流](../../../../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L23)、[配置注入](../../../../backend/src/main/scala/ahc/Main.scala#L74)。

| 组 | 工作树、数据库、限流 | 启动命令和实际浏览器证据 |
| --- | --- | --- |
| T2 A1–A3 | `m4-043-t2-native`；A1/A2 无验收库，A3 新空库 `ahc_m4_043_t2_verify`（363794，PG 16.13），默认限流。 | `npm.cmd ci`、`powershell -NoProfile -File scripts/verify.ps1`；按授权单独运行 `npm.cmd run build`，随后首次运行 `node --test agent-skill/test/`。见 [工作树与命令输出](r1-t2-a1-a4.txt)。 |
| T2 A3 独立负载 | 同原生检出；新空库 `ahc_m4_043_t2_load`（363795），默认限流。 | 从后端执行 `sbt loadTest`，无浏览器。见 [第一组摘要](r1-t2-a1-a4.txt)。 |
| T2 A4 | 同原生检出；实服库 `ahc_m4_043_t2_contract`（363796），默认限流。 | `sbt runMain ahc.ContractExport <输出目录>`，实际服务以 curl 调用 `GET /api/v1/agent/tools`。见 [导出命令、实服请求和响应哈希](r1-t2-a1-a4.txt)。 |
| T2 A6–A9 | `m4-043-t2-browser`；新空库 `ahc_m4_043_t2_a6`（373683），默认限流、在场宽限 90 秒。 | 后端 `sbt run`，Vite `npm run dev -- --host localhost --port 5173 --strictPort`；Playwright `test --config <runner>/playwright.cjs --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g "043 S0"`。完整 Chromium 159.0.8154.6，A6 H1 有头，A6 H2 和 A7–A9 H1/H2 无头。Win32 独立桌面 `AHC043-a56b572c0ce4`，绑定原生窗口，输入桌面保持 `Default`。三项反节流参数均移除。见 [包](r1-t2-a6-a9.zip) 内 `runner-source/service-worker.cjs`、`command.json`、`browser-preflight.json`、`desktop-qualification.json`、`r2-presence-samples.txt` 开头两条 CDP 读回。 |
| T2 A11 | 原生检出；新空库 `ahc_m4_043_t2_a11`（374061），默认限流。 | 使用 curl 发出 10 次 gate、11 次 IP 配对，无浏览器。见 [curl 脱敏输出](r1-t2-a11-curl.jsonl)、[库及结果回执](../../043_r1.md#d-041-与-t2-a11)。 |
| T2 A12 首轮 | 浏览器检出；新空库 `ahc_m4_043_t2_a12`（374439），IP 1000/min，宽限 90 秒。 | 同 A6–A9 的后端/Vite 服务命令。按工单顺序逐文件执行 `test --config <runner>/playwright.cjs --workers=1 --retries=0 e2e/<文件>`；组间最短 95.216 秒。Chromium 159.0.8154.6，常规 11 文件无头。独立桌面 `AHC043-c95d08c1cb77` 上的 `m1-presence` 首轮 A、B 实际均有头。见 [包](r1-t2-a12.zip) 内 `service-ready.json`、`presence-gaps.jsonl`、各文件目录 `command.json`、`browser.jsonl`、`m1-presence/r2-presence-samples.txt`。 |
| T2 A12 D-042 | 浏览器检出；新空库 `ahc_m4_043_t2_a12_presence`（375951），IP 1000/min，宽限 90 秒。 | 同上服务命令；唯一 `test --config <runner>/playwright-presence.cjs --workers=1 --retries=0 e2e/m1-presence.spec.ts`。Chromium 同版本，A 有头、B 无头，三项反节流参数移除。Win32 独立桌面 `AHC043-d434741c9310`，继承核验退出 0。见 [复验包](r1-t2-d042-presence.zip) 内 `runner-source/service-worker.cjs`、`command.json`、`browser.jsonl`、`desktop-inheritance.json`、`r2-d042-presence-samples.txt`。 |
| T2 A5/A10 首轮 | 真人专用新空库（OID 374817）；工单要求默认限流。 | 人类浏览器为 Chromium 159.0.8154.6、1440×900、H1/H2/H3 独立无头上下文，三项反节流参数移除。正式 A5 命令只启动一次，退出 1。完整首轮启动参数和 DB 名未列入该公开摘要。见 [步骤](r1-t2-a5-steps.txt)、[首轮回执](../../043_r1.md)。 |
| T2 A5/A10 D-042 | `m4-043-t2-a5`；新空库 `ahc_m4_043_t2_a5_d042`（376329），默认限流。 | 前后端分别在本机 18443、18444；Playwright `test --config playwright.cjs --workers=1 --retries=0 e2e/m4-acceptance.spec.ts -g @043-a5$`。Chromium 159.0.8154.6、1440×900、三个独立无头上下文，三项反节流参数移除。见 [时间线](r1-t2-d042-a5-steps.txt) 和 [包](r1-t2-d042-a5.zip) 内 `run-start.json`、`browser-observations.jsonl`。 |
| T2 A13 | 浏览器检出；新空库 `ahc_m4_043_t2_a13_load`（376707，PG 16.13），默认限流，宽限 90 秒。 | 本机后端 8080、Vite 5173，服务命令同 A6–A9。准备阶段由私有 `load-worker.cjs` 以完整 Chromium 159.0.8154.6、无头模式启动，配置排除三项反节流参数。CDP 无法读回完整启动命令，正式 `e2e/m2-load.spec.ts` 尚未调用。见 [A13 包](r1-t2-a13-runner.zip) 内 `runner-source/load-worker.cjs`、`runner-source/Invoke-Browser.ps1`、`runner-source/service-worker.cjs`、`service-ready.json`、`browser-preflight.json`、`load/finished.json`。 |
| 原 T A14 | `m4-043-r1-native`；`ahc_m4_043_r1_a14`（351910），A14 公开产物比较未列限流值。 | Playwright 单 worker、零重试，`e2e/m4-acceptance.spec.ts` 筛选 `@043-a14`；完整 Chromium 159.0.8154.6，无头、1440×900，`VITE_AHC_SKILL_URL` 未设置。1/1，Playwright 8.5 秒。见 [产物对照和浏览器输出](r1-a14-dist-comparison.txt)、[截图](r1-a14-skill-default.png)。 |

各组明确排除的反节流参数是 `--disable-background-timer-throttling`、`--disable-backgrounding-occluded-windows` 和 `--disable-renderer-backgrounding`。实际参数按上表的 CDP 读回证据核对。

## A13 负载对照

| 指标 | T2 A13 | M3（029 r1） | M2（020 r2） |
| --- | --- | --- | --- |
| 十名玩家时延 | 未测得 | p50 4.8–5.0 ms、p95 10.2–10.8 ms、全体 max 33.2 ms | p50 2.4–2.5 ms、p95 5.6–6.0 ms、全体 max 10.4 ms |
| 后端 CPU 占整机容量 | 未测得 | 3.655%，完整 60 秒窗口，边界按重叠时长分摊 | 2.153%，取完全落入窗口的 55.146 秒 |
| L1–L6 与 S1–S3 的 429／5xx | 未测得 | 历史 L1–L6 通过 | 历史 L1–L6 通过 |

041 已 DONE 并进入 T2，前端社交、聊天和圈改用 Relay 推送并保留 30 秒兜底及断线重连刷新。041 的 30 秒安静窗口记录四个端点请求数 1／1／1／0。A13 未形成并发负载样本，当前只有历史对照。见 [A13 终态包](r1-t2-a13-runner.zip) 内 `load/comparison.json`、[041 评审](../../../reviews/041_r1.md)、[M3 负载回执](../../029_r1.md)、[M2 负载回执](../../020_r2.md)。

## 待完成证据

- **A5/A10**。等待 Claude 对 H2 相机取色缺陷的裁定。仍缺第④–⑦步、A10 两项端到端，以及覆盖这些步骤的用户会话、journal、服务器请求归属和链校验证据。
- **A13**。启动源、CDP 错误及数据库前后检查已归档，等待 Claude 裁定。L1–L6、十人逐账号时延、CPU、S1–S3 的请求统计与 429／5xx 待正式负载结果。

D-043 的暂停条件仍以 Claude 正式接受 M4、推送受测提交到 `origin/main` 和推送附注标签 `m4` 为准。见 [决策记录](../../../shared/decisions.md)。
