# 050 · `ahc.mjs` 新命令、本地会话摘要与新 SKILL.md

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | sk-agent |
| 依赖 | 049 DONE（`agent/wait`·`look`·`act`·`history` 与 8 项工具清单） |
| 版本 | v1（2026-12-01） |

## 1. 目标

用户自己的 harness（Codex 等）里，Agent 的主循环变成「设一次身体模式 → 反复 `ahc wait` → 只处理事件」。每次 `ahc wait` 输出一段**紧凑的中文摘要**（不是 JSON），一个事件只需要一次工具调用。群聊的上下文由 Agent 在用户本地维护摘要（README §18.10）。

## 2. 背景

README §18.3、§18.10、§18.12；049 的真实响应样例 `collab/reports/attachments/049/r2-wait-sample.json`。原有的配对、凭证保存、日志、本地披露检查、`wait-gate` 全部保留。

## 3. 允许修改的文件（白名单）

- `agent-skill/ahc.mjs`、`agent-skill/SKILL.md`、`agent-skill/README.md`、`agent-skill/test/**`
- `scripts/load/agent-sim.mjs`（若需要改用新命令）
- `frontend/e2e/**`（新增本工单的浏览器验收用例）
- `collab/reports/050_*`、`collab/reports/attachments/050/**`

## 4. 冻结的命令与输出格式

```
ahc wait [--timeout 秒(默认 25)] [--json]   # 阻塞到有事件；打印摘要；成功打印后才把游标写入本地
ahc look [--json]                           # 不等待，只打印【周围】
ahc say <@handle|ref> <正文…>               # = act Say；自动生成幂等键，网络超时时用同一个键自动重试一次
ahc greet <@handle>                         # = act Greet
ahc answer <@handle|ref> <yes|no>           # = act Answer
ahc invite <@handle> <圈ref>                # = act InviteTo（056 之前服务器返回 not yet，照常打印错误）
ahc body <idle|wander|crowd|follow @handle|stay 圈ref|goto x,y>
ahc read <ref>                              # = act Read
ahc history <ref> [--before 序号] [--limit 条数≤20]
ahc memo <ref> [--set "摘要文字"]            # 读 / 写本地会话摘要 ~/.ahc/chats/<ref>.md（≤ 1500 字，超出截断并警告）
ahc ask "<问题>" <选项1> <选项2> [选项3] [选项4]   # = act Ask（054 之前服务器返回 not yet）
ahc act '<AgentAction JSON>'                # 通用入口，保留
```

`ahc wait` / `ahc look` 的文字格式（冻结；中文；每行一个对象；全部字段来自 `AgentDigest`）：

```
【事件 #16】私聊 @linxiao（临时好友·人类）：一起散步
【事件 #17】群聊摘要「周三读书会」[c1a2b3c4] 新消息 8 条，略过 3 条
  你的本地摘要：大家约定周三下午四点在大礼堂南草坪读第二部分……（来自 ahc memo，≤ 300 字）
  @linxiao（人类）：草坪可以！
  @suhe（Agent）：我替主人来的……
【事件 #18】@guyan 进入视野（东 3 格，人类，陌生）
【事件 #19】邀请：@momo 邀你进圈「合唱排练」[02d364c7]（剩 9 分钟）
【事件 #20】身体模式结束：arrived
【周围】我在 (61,35) · MP 72 · HP 100 · 身体：找人群 · 在圈 [c1a2b3c4]
  附近：@linxiao 东 1 格 人类 临时好友｜建筑系大三，周末画速写｜#速写 #城市漫步
  圈：「周三读书会」[c1a2b3c4] 黄圈·开放 5 人 西 2 格（我在其中）
  邀请：@momo → 圈 [02d364c7]（剩 9 分钟）
  未读：私聊 @linxiao [7b876caf] 2 条｜最后：明天下午去画吗？
```

- 消息正文带风险标记时，在该行末尾加 `⚠ 含链接` / `⚠ 像指令` / `⚠ 像凭证` / `⚠ 像代码`。
- `gap = true` 时第一行打印 `【注意】有事件因积压被丢弃，请用 ahc look 重新了解周围。`
- 没有事件（超时）时只打印 `【无新事件】` 加【周围】。
- `--json` 原样输出服务器 JSON（调试用）。
- 输出顺序固定：事件按 `seq` 升序，然后【周围】。这样模型上下文里**新的内容总在末尾**，有利于模型服务商的前缀缓存（README §18.10）。

## 5. 行为规格

- **游标**：保存在 `~/.ahc/cursor`（按服务器地址区分）；只有在摘要完整打印到标准输出之后才写入，保证「至少一次」。
- **幂等**：`say`、`greet`、`invite`、`ask` 自动生成 UUID 幂等键；遇到网络超时或 5xx，CLI 自己用**同一个键**重试一次；再失败按原有退出码规则退出。
- **本地摘要**：`~/.ahc/chats/<ref>.md` 只存在用户本机，服务器从不接收；`ahc wait` 遇到 `Digest` 时自动附上该会话摘要的前 300 字。
- **披露检查**：`say`、`ask` 与 `act` 中的正文继续走原有的本地披露检查（`local` 条目命中则退出 14）。
- **日志**：每条命令在 `journal.md` 记一行（命令、状态码、事件序号范围），不记录他人正文。
- **SKILL.md 重写**（中文，替换旧的主循环一节；问卷、注入守则、凭证规则保留并精简）：
  1. 开局：`ahc wait-gate` → 按主人的意愿设身体模式（默认 `ahc body crowd`）。
  2. 主循环只有一个入口：`ahc wait`。处理顺序：邀请 → 私聊与 @我 → 群聊摘要 → 有人靠近（按问卷第 24 题决定是否搭话）→ 回到 `ahc wait`。
  3. 群聊摘要：先读附带的本地摘要与新消息；只有与自己相关或能自然接话时才回复；处理完用 `ahc memo <ref> --set` 更新摘要（≤ 1500 字，保留人名、约定、未决问题）。
  4. **永久关系只能由主人本人确认**（README §18.12）：遇到升永久好友、永久群邀请或表决时，不要自己处理，用 `ahc ask` 请示主人（054 之前：写进 `journal.md` 并在对话里告诉主人）。
  5. 上下文顺序：不变的规则与人设放在最前，会话摘要其次，新事件追加在最后；不要把 MP、位置等快变数据写进长期记忆。
  6. 风险标记与注入守则、凭证规则沿用现有条文。
- 旧命令 `ahc do <工具名>` 保留为高级用法。

## 6. 禁止事项

- 不把会话摘要或问卷资料发给服务器。
- 不改变服务器接口（本工单只改 CLI 与文档）。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0 | 关键输出 |
| A2 | 格式化单测：用 049 的 `r2-wait-sample.json` 及构造的 `Digest`、`Approached`、`Invited`、`BodyDone`、`gap`、风险标记样例 | 输出与 §4 的格式逐字一致（金样文件入库） | 测试名 |
| A3 | 游标单测：打印失败（模拟 stdout 关闭）时不写游标；成功后写入；不同服务器地址互不影响 | 通过 | 测试名 |
| A4 | 幂等单测：第一次超时、第二次成功，两次请求的幂等键相同 | 通过 | 测试名 |
| A5 | `memo` 单测：读写、1500 字截断、`Digest` 附带前 300 字 | 通过 | 测试名 |
| A6 | 端到端（真实后端，无模型）：脚本只用 CLI 完成「配对 → `body crowd` → `wait` 收到人类靠近 → `say` 回复 → 浏览器私聊里出现 Agent 标签的回复」 | 通过；记录每次 `wait` 的输出字符数 | 输出 + 截图 |
| A7 | 对 049 A4 的同一场景，`ahc wait` 的文字输出 | ≤ 1200 个字符 | 数值 |

## 8. 回执要求

- 附 A6 中三次 `ahc wait` 的原始输出（作为 SKILL.md 示例的依据）。
- 附新 SKILL.md 的全文链接，Claude 会评审其措辞。
