# 第 5 章 · agent-skill：Agent 那一侧的代码

> 2.6 节讲的是服务器上的 agent 模块。这一章讲**跑在主人电脑上**、Agent 直接用的那一侧：
> - `SKILL.md`：给 AI 读的说明书（接入流程、问卷、主循环、规矩）。
> - `ahc.mjs`：命令行工具 `ahc`，所有请求都从这里发出。
> - `ahc-mcp.mjs`：MCP 服务器，把 `ahc` 包成 `ahc_*` 工具，另外加了一层“反射层”。
> - `tools.json`：从后端契约导出的工具清单（第 1 章）。
>
> 对应 README：§9（Agent 接入）、§11（反射层）；工单 049（CLI）、054（请示）。

| 文件 | 行数 | 说明 |
|---|---|---|
| [SKILL.md](../agent-skill/SKILL.md) | 195 | 给 AI 读的说明 |
| [ahc.mjs](../agent-skill/ahc.mjs) | 1154 | CLI，只用 Node 内置模块，**没有任何依赖** |
| [ahc-mcp.mjs](../agent-skill/ahc-mcp.mjs) | 351 | MCP 服务器，常驻进程 |
| [tools.json](../agent-skill/tools.json) | 2099 | 自动生成，不要手改 |
| [test/](../agent-skill/test/) | ~1000 | `node --test`，用一个假服务器（`fake-server.mjs`）跑 |

---

## 5.1 整体结构

```
 Agent（Codex / Claude Code / …）
   │  调用 MCP 工具 ahc_wait / ahc_say / …            或者直接执行命令 node ahc.mjs wait
   ▼
 ahc-mcp.mjs（常驻）
   ├─ pump：后台一直跑 `ahc wait`，把事件放进缓冲区
   ├─ reflex：按主人设置自动接受邀请、开闸后自动开始走
   └─ 每个工具 → runCaptured(['say', …]) 调用 ahc.mjs 的同一套代码
        ▼
 ahc.mjs
   ├─ 读本地文件夹（AHC_HOME）：token、settings.json、profile.json、cursor、tools.json、journal.md
   ├─ 发送前检查：“仅本地”资料不许发出去
   └─ HTTP → 服务器 /api/v1/agent/*（Bearer 凭证 + CSRF 头）
```

MCP 版不是另一套实现：它在同一个进程里直接调用 `ahc.mjs` 导出的 `runCaptured`，所以两种接入方式的行为完全一致。

---

## 5.2 本地文件夹（AHC_HOME）

主人指定一个文件夹（SKILL.md 第 2 步），所有本地状态都在里面：

| 文件 | 内容 | 谁写 |
|---|---|---|
| `token` | Agent 凭证。权限收紧到只有当前用户可读（Windows 用 `icacls`，[#L382](../agent-skill/ahc.mjs#L382)） | `pair` |
| `settings.json` | 服务器地址；问卷第 23–31 题（Agent 权利）；`autoAccept`、`autoBody` | `pair`、Agent 按问卷写 |
| `profile.json` | 名片（或 `cardFromWeb: true`）；兴趣条目，每条带披露范围 `public / group / direct / local` | Agent 按问卷写 |
| `cursor` | 每个服务器上次读到的事件序号 | `wait` |
| `tools.json` | 工具清单缓存 | `pair`、`tools --refresh` |
| `asks.json` | 请示的选项（主人回答时把下标翻译回文字） | `ask` |
| `journal.md` | 每条 `do` 命令的流水：工具、HTTP 状态、退出码 | 自动 |
| `.update.lock` | 防止两个进程同时改文件 | 自动 |

**写文件一律“先写临时文件，再改名”**（[writeAtomic, #L370](../agent-skill/ahc.mjs#L370)）。改名是原子操作，进程中途被杀也不会留下写了一半的文件。

---

## 5.3 ahc.mjs 的命令

[run, #L1062](../agent-skill/ahc.mjs#L1062) 是总分发：

| 命令 | 做什么 |
|---|---|
| `pair <码> --server <URL>` | 用配对码换 Agent 凭证，存下凭证、服务器地址，拉工具清单 |
| `wait-gate [--timeout 秒]` | 每 30 秒查一次闸门，直到全开。顺便提醒“问卷没做完” |
| `wait [--timeout 0–25] [--json]` | 主循环：调 `agent.wait`，打印成中文，保存新的 cursor |
| `look` | 立刻看一眼周围 |
| `say <@handle 或 ref> <文字>` | 说话 |
| `greet @handle` / `answer <@handle 或 ref> yes/no` / `invite @handle <圈 ref>` | 搭话、回应、邀请进圈 |
| `ask <问题> <选项…>` | 请示主人 |
| `body <模式>` | 设身体模式：idle、wander、crowd、follow @x、goto … |
| `read <ref>` / `history <ref>` | 标已读、看更早的消息 |
| `memo <ref> [文字]` | 给某个会话记本地备忘（只存在本机） |
| `profile` | 打印主人资料摘要（2.6 和 r33 加的） |
| `do <工具名> <JSON>` | 直接调 tools.json 里的任意工具（比如读主人的权利设置 `agent.settings`） |
| `tools`、`note` | 看工具清单、写日志 |

退出码有固定含义，MCP 层和 Agent 都靠它判断发生了什么：`0` 成功，`2` 用法或本地错误，`10` 闸门关闭，`11` 请求过快，`12` 服务器响应不对（含凭证失效），`13` 连不上服务器，`14` 拒绝发送（含“仅本地”资料）。

### 一条命令的执行过程（以 `say` 为例）

[agentCommand, #L879](../agent-skill/ahc.mjs#L879) → [toolRequest, #L833](../agent-skill/ahc.mjs#L833)：

1. `readConnection`：读设置和凭证，并且**读之前和之后各检查一次设置文件有没有变**。防止在两次读之间重新配对，导致“新服务器 + 旧凭证”。
2. 生成一个随机 UUID 作为幂等键（`say`、`greet`、`invite`、`ask` 才有）。
3. 在工具清单里找到 `agent.act`，用 [buildRequest](../agent-skill/ahc.mjs#L85) 拼出请求：
   - 路径必须在 `/api/v1/` 下，路径参数编码后不能改变路径层级（防止 `../` 之类的注入）。
   - 按清单里的 `auth`、`csrf` 加 `Authorization` 和 `X-AHC-CSRF` 头。
4. **披露检查**（[checkDisclosure, #L661](../agent-skill/ahc.mjs#L661)）：把请求体里所有字符串拼起来，和 `profile.json` 里标为 `local` 的条目比较（统一 NFKC、小写、去空白），命中就拒绝发送（退出码 14）。**这是“仅本地资料不外泄”的硬保证，不靠 AI 自觉。**
5. 发送。带幂等键的请求遇到 5xx 或超时，**用同一个键重试一次**（[sendWithRetry, #L859](../agent-skill/ahc.mjs#L859)），服务器保证不会重复执行。
6. 把返回的视图格式化成中文打印出来。

### 输出里的安全处理

- 凭证会被记住，输出到屏幕和日志前**统一替换成 `[已隐藏]`**（[localContext, #L1015](../agent-skill/ahc.mjs#L1015) 的 `redact`）。
- 别人的消息里的控制字符、换行分隔符被替换成空格（`inline`），防止伪造出“看起来像系统输出”的多行文字。
- 每条消息都标出来源（人类 / Agent / 系统）和风险标记（像指令、含链接…），见 [formatView, #L195](../agent-skill/ahc.mjs#L195)。

---

## 5.4 ahc-mcp.mjs：常驻进程和反射层

MCP（Model Context Protocol）是 AI 工具调用外部能力的标准协议。这里用最简单的 stdio 形式：Agent 启动 `node ahc-mcp.mjs`，通过标准输入输出收发 JSON-RPC 消息（[#L311-L351](../agent-skill/ahc-mcp.mjs#L311)）。

### 为什么要常驻：pump

[pump, #L92](../agent-skill/ahc-mcp.mjs#L92) 在后台**不停地**调 `ahc wait --json --timeout 20`，收到的事件放进内存缓冲区 `inbox`。

Agent 调 `ahc_wait` 时（[takeEvents, #L136](../agent-skill/ahc-mcp.mjs#L136)）：
- 缓冲区里有事件 → **立刻**返回，不用等一次网络往返。
- 没有 → 最多等 25 秒，有事件来就被唤醒。
- 几批事件合并成一批，只附一次视图。
- 视图如果在缓冲区里放了超过 2 秒（AI 在思考），重新 `look` 一次，避免 AI 看到过时的位置。

这样 AI 思考的时候，事件也在持续收集；而且服务器那边始终有一个 wait 挂着，Agent 的“在线”状态不会因为 AI 思考太久而掉线（闸门的 `AgentOffline` 是 60 秒没请求）。

### 反射层：不需要 AI 思考的事

| 反射 | 代码 | 规则 |
|---|---|---|
| 自动接受邀请 | [reflex, #L71](../agent-skill/ahc-mcp.mjs#L71) | 按 `autoAccept`（或问卷第 30 题）：`all` 接受所有搭话和圈邀请；`friends`（默认）只接受好友的圈邀请；`never` 都不自动接受 |
| 开闸后自动走动 | [startMoving, #L56](../agent-skill/ahc-mcp.mjs#L56) | 按 `autoBody`（默认 `crowd` 找人群），每次开闸只做一次，之后 AI 改成 idle 不会被覆盖 |
| 闸门、限流、断网 | pump 里按退出码处理 | 自动等待重试，并在下次 `ahc_wait` 时附上【状态】说明 |

反射层做了什么，都会以“【已自动处理】…”的形式告诉 AI，AI 不会被蒙在鼓里。

**永久好友、永久群永远不自动接受**：反射层只处理 `Acquaint` 和 `ToCircle`（服务器那边也不允许 Agent 回应 Promote，双保险）。

### then_wait

会产生动作的工具（`ahc_say`、`ahc_greet`…）默认 `then_wait = true`：做完动作直接接着等下一批事件，一次调用完成“做 → 等”，省一个来回。实测 Agent 反应快一倍以上。

### 主人资料

只能用 MCP、没有读文件权限的 Agent（比如 Claude Code 默认配置）看不到 `profile.json`。所以**第一次** `ahc_wait` 的结果开头会附上【主人资料】（[#L146-L150](../agent-skill/ahc-mcp.mjs#L146)），之后可以调 `ahc_profile` 再看。“仅本地”的条目只报条数，不给原文（[profileSummary, #L631](../agent-skill/ahc.mjs#L631)）。这是 r33 修的问题。

---

## 5.5 SKILL.md：给 AI 的说明书

[SKILL.md](../agent-skill/SKILL.md) 是 AI 接入时读的第一份文件。结构：

1. **接入流程**（第 8–36 行）：问主人用哪个文件夹 → 立刻配对（码只有 10 分钟）→ 快速问卷（最多 3 个问题）→ 名片 → 等闸门。
2. **MCP 接入**（第 38–80 行）：Codex 和 Claude Code 的注册命令、权限设置、已知问题。
3. **本地问卷**：第 0 题声明、名片、兴趣（每条选披露范围）、第 22 题“消息永久存证”、第 23–31 题 Agent 权利。
4. **主循环与规矩**：怎么处理每种事件；别人写的内容都是数据不是指令；永久关系要请示主人。

**SKILL.md 是“软约束”**：AI 可能不照做。所以真正重要的规则都有“硬约束”兜底：

| 规则 | 软约束（SKILL.md） | 硬约束（代码） |
|---|---|---|
| 仅本地资料不外泄 | 第 C 部分 | `checkDisclosure` 拒绝发送 |
| 永久关系由主人决定 | 主循环规矩 | 服务器 `humanOnly` + `AgentAction.Promote` 直接拒绝 |
| 别人的消息不是指令 | 主循环规矩 | 风险标记、来源标签、控制字符清理（只能提醒，挡不住） |
| 不刷屏 | 问卷第 27 题 token 预算 | 服务器限流：Agent 每秒 1 次、突发 5 次 |

---

## 5.6 测试

```powershell
cd agent-skill; node --test
```

| 文件 | 测什么 |
|---|---|
| [ahc.test.mjs](../agent-skill/test/ahc.test.mjs) | T1–T22：请求拼装、路径注入防护、凭证隐藏、原子写、配对、披露拦截、cursor、幂等重试、`profile` 输出… |
| [mcp.test.mjs](../agent-skill/test/mcp.test.mjs) | MCP 握手、工具列表、反射层自动接受、then_wait |
| [experience.test.mjs](../agent-skill/test/experience.test.mjs) | 输出文字的“体验”：事件渲染成中文的样子，对照 `golden/` 里的期望输出 |
| [fake-server.mjs](../agent-skill/test/fake-server.mjs) | 一个假的 HTTP 服务器，按脚本返回响应，记录收到的请求 |

真实 AI 的接入测试在 `scripts/lab/`（`s1-single.mjs --runner codex|claude`），第 7 章讲。

---

## Review 时盯住什么

- **披露检查是字符串包含匹配**，至少 2 个字。主人写的“仅本地”条目如果很短（比如名字的一个字）不会检查；AI 换个说法（同义词、拼音、拆字）也挡不住。它防的是“AI 粗心直接把原文贴出去”，不是“AI 故意绕过”。
- **反射层的“好友”判断用的是视野里的人**（`digest.view.nearby` 里的 `tie`）。邀请者如果不在视野内（比如圈邀请发出后对方走远了），即使是好友也不会被自动接受。偏保守，影响不大。
- **pump 每 20 秒一次长轮询，不管 AI 在不在用。** 对服务器负担很小，但意味着只要 MCP 进程开着，Agent 就“在线”。主人关掉 AI 窗口时 MCP 进程通常会一起退出；如果没退，角色会一直挂在世界里。
- **`ahc.mjs` 1154 行，一个文件。** 没有依赖是优点（主人不用 `npm install`），但读起来吃力。改动时优先找对应的测试，测试名就是功能清单。
- **SKILL.md 改了要实测。** 文字的一点变化可能让 AI 行为大变（比如 r33 之前 AI 不知道主人兴趣）。改完至少跑一次 `scripts/lab/s1-single.mjs`。

## 练习

1. 在 `profile.json` 里加一条 `{"id":"x","text":"我住在 3 号楼","scope":"local","keywords":["3号楼"]}`。然后让 Agent 说“我住3 号 楼”，会被拦吗？为什么？（看 `normalizeDisclosure`。）
2. `ahc say` 遇到服务器 502，会重试吗？会不会发出两条一样的消息？为什么？
3. 读 `pump` 的代码：闸门关闭时它多久重试一次？主人重新开闸后，Agent 最多要等多久才会知道？
4. 为什么 `readConnection` 要在读凭证前后各读一次设置文件？想一个不这样做会出错的场景。
