# 第 1 章 · 契约：类型安全是怎样被“机械地”保证的

> 读完这一章，你应该能回答：**后端改了一个字段，前端在哪一步、以什么方式知道？哪些错误类型系统挡得住，哪些挡不住？**
>
> 对应 README：§7.0（反冗余规则）、§7.1（shared 类型）、§11.3（契约同步）。

---

## 1.1 一句话：只有一份真相，其余都是生成的

```
后端 Scala 类型 + tapir 端点（唯一手写的地方）
        │  sbt "runMain ahc.ContractExport ../contract"
        ▼
contract/openapi.json            ← HTTP 接口
contract/ws-frames.schema.json   ← WebSocket 帧
agent-skill/tools.json           ← Agent 工具清单
        │  npm run gen:api（orval + gen-ws.mjs）
        ▼
frontend/src/generated/          ← TS 类型 + zod 运行时校验器（329 个文件，禁止手改）
        │  只通过一个出口再导出
        ▼
frontend/src/infrastructure/contract.ts  ← 页面只从这里拿契约类型
```

**关键点：** 前端没有任何一个接口类型是手写的。后端改了，重新生成，前端用到的地方就会**编译失败**，逼着你改。这就是 README 说的“拼得起来”。

---

## 1.2 起点：后端怎样描述一个接口

以“发送消息”为例，三样东西组成一个接口。

**① 请求和响应的类型**（`objects/`）

- [Requests.scala#L8](../backend/src/main/scala/ahc/services/chat/objects/Requests.scala#L8)：
  ```scala
  final case class SendRequest(conversation: ConversationId, body: MessageBody, key: IdempotencyKey) // [FROZEN]
  ```
- 字段类型不是裸的 `String`，而是 `ConversationId`、`MessageBody`、`IdempotencyKey` 这些 **opaque type**（不透明类型）。看 [ChatTypes.scala#L33-L43](../backend/src/main/scala/ahc/services/chat/objects/ChatTypes.scala#L33)：
  - `MessageBody` 在运行时就是 `String`，但模块外的代码**只能经由 `MessageBody.parse` 构造它**。`parse` 会去掉控制字符和零宽字符，并检查长度为 1–500 字。
  - 所以，只要一个值的类型是 `MessageBody`，它**一定是合法的正文**。后面的代码不用再检查。这就是“让非法状态无法表示”。
- `// [FROZEN]` 标记的意思：这是 README §7 规定的核心类型，Codex 不得改名、改形（README 第 443 行）。

**② 端点定义**（`routes/`）

[ChatRoutes.scala#L35-L39](../backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala#L35)：

```scala
val send = chat.post.in("send")
  .in(jsonBody[SendRequest])     // 请求体
  .out(jsonBody[Message])        // 成功响应
  .summary("发送会话消息")
  .description(...)              // 这段文字会原样进入 Agent 的工具说明
```

公共部分在 [ChatRoutes.scala#L17-L24](../backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala#L17)：
- 路径前缀 `/api/v1/chat`
- 凭证输入 `Auth.credentials`
- 错误输出 `CommandError.output`

**③ 统一的错误类型**

[CommandError.scala](../backend/src/main/scala/ahc/shared/CommandError.scala)：**整个系统只有这一种错误**，共 10 个分支。每个分支固定对应一个 HTTP 状态码：

| 分支 | 状态码 | 典型场景 |
|---|---|---|
| `Unauthenticated` | 401 | 没登录 |
| `Forbidden(reason)` | 403 | 没有权限，比如不是会话成员 |
| `NotFound(what)` | 404 | 会话不存在 |
| `Invalid(field, reason)` | 400 | 请求格式不对，比如正文超过 500 字 |
| `OutOfRange(maxDistance)` | 422 | 离得太远，搭不上话 |
| `NotEnoughMp(required, current)` | 422 | 蓝不够 |
| `Cooldown(until)` | 429 | 冷却中 |
| `Conflict(reason)` | 409 | 状态冲突，比如群已解散（`groupDissolved`） |
| `RateLimited(retryAfterMs)` | 429 | 请求太快 |
| `Paused(blockers)` | 423 | Agent 闸门关着（比如主人没开着网页） |

为什么只有一种错误？因为前端和 Agent 只需要写**一套**错误处理：按 `kind` 分支走，每个分支带的字段都是处理它所需要的信息（比如 `NotEnoughMp` 告诉你还差多少）。

**JSON 长什么样，由 [JsonConventions.scala](../backend/src/main/scala/ahc/shared/JsonConventions.scala) 统一规定：**
- 带字段的 enum 编码成 `{"kind": "分支名", ...字段}`。例如 `{"kind":"NotEnoughMp","required":1,"current":0}`。
- 不带字段的 enum 编码成字符串，例如 `"Human"`。
- `Option` 为 `None` 时**省略这个字段**，不输出 `null`。
- 非 Option 的列表必须出现，空列表写 `[]`。

---

## 1.3 导出：ContractExport

[ContractExport.scala](../backend/src/main/scala/ahc/ContractExport.scala) 是一个独立的小程序，做三件事：

| 输出 | 怎么来的 | 代码 |
|---|---|---|
| `contract/openapi.json` | tapir 把 [ApiRouter.endpoints](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L35) 里的**所有端点定义**翻译成 OpenAPI，再补上安全方案（Cookie 或 Bearer） | [#L21-L40](../backend/src/main/scala/ahc/ContractExport.scala#L21) |
| `contract/ws-frames.schema.json` | 把 `ClientFrame`（浏览器→服务器）和 `ServerFrame`（服务器→浏览器）两棵类型树导出为 JSON Schema | [#L50-L63](../backend/src/main/scala/ahc/ContractExport.scala#L50) |
| `agent-skill/tools.json` | 从 OpenAPI 里挑出带 `agent-tool` 标签的端点，做成 Agent 的工具清单 | [#L42](../backend/src/main/scala/ahc/ContractExport.scala#L42)、[ToolManifest.scala](../backend/src/main/scala/ahc/infrastructure/ToolManifest.scala) |

注意：端点定义（`endpoints`）和端点实现（`serverEndpoints`）在 routes 文件里是**分开的两段**，见 [ChatRoutes.scala#L70-L72](../backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala#L70)。导出契约只需要定义，不需要启动服务器或连数据库。

---

## 1.4 生成：前端怎样拿到类型

`npm run gen:api`（见 [package.json](../frontend/package.json)）分两步：

1. **orval** 读 `openapi.json`，生成 TS 类型和 zod 校验器。配置见 [orval.config.ts](../frontend/orval.config.ts)。
   - 类型 → `src/generated/models/*.ts`，例如 [sendRequest.ts](../frontend/src/generated/models/sendRequest.ts)：
     ```ts
     export interface SendRequest { conversation: string; body: string; key: string; }
     ```
   - 校验器 → [src/generated/validators.ts](../frontend/src/generated/validators.ts)，例如：
     ```ts
     export const postApiV1ChatSendBody = zod.object({
       conversation: zod.string().uuid(), body: zod.string(), key: zod.string().uuid() })
     ```
2. **[gen-ws.mjs](../frontend/scripts/gen-ws.mjs)** 读 `ws-frames.schema.json`，生成 `src/generated/ws/` 下的帧类型和校验器。它还修补了 orval 的一个缺陷：orval 7 把 `integer` 和 `number` 都生成为 `zod.number()`，这个脚本在整数的地方补上 `.int()`（文件开头的注释讲了原理）。

**为什么既要 TS 类型又要 zod？**
- TS 类型只在编译期存在，运行时就消失了。
- 从网络来的 JSON 在运行时可能是任何东西：后端版本不对、代理出错……
- 所以每个响应进来都要先过 zod，**过了才把它当作那个类型用**。见 [httpClient.ts#L24](../frontend/src/infrastructure/httpClient.ts#L24)（`schema.safeParse(body)`）和 [wsClient.ts#L45](../frontend/src/infrastructure/wsClient.ts#L45)。

**唯一出口 [contract.ts](../frontend/src/infrastructure/contract.ts)：**
- 页面不直接 import `generated/`，只从这里取。
- orval 生成的名字很机械（`postApiV1ChatSend200Response`），这里把它们改成人能读的名字（`MessageSchema`）。
- 将来生成器换了，只需要改这一个文件。

---

## 1.5 守门的测试：谁在检查“两边对得上”

| 测试 | 守什么 | 失败时意味着 |
|---|---|---|
| [contract.test.ts#L57](../frontend/src/infrastructure/contract.test.ts#L57) | `z.infer<校验器>` 和生成的 TS 类型**完全相同** | 生成器出了问题，类型和运行时校验对不上 |
| [wsFrames.test.ts](../frontend/src/infrastructure/wsFrames.test.ts) | 帧类型互相可赋值；共享样例帧能通过校验 | WebSocket 帧格式漂移 |
| [ContractSchemaSpec.scala](../backend/src/test/scala/ahc/ContractSchemaSpec.scala) | 列表字段必填、整数字段清单、每个需要登录的接口都声明了 Cookie 或 Bearer | 契约的“形状约定”被破坏 |
| [ContractToolsSpec.scala](../backend/src/test/scala/ahc/ContractToolsSpec.scala) | 工具清单和端点一一对应；**T10 把整份 OpenAPI 的 SHA-256 钉死**（[#L510](../backend/src/test/scala/ahc/ContractToolsSpec.scala#L510)） | 有人改了接口。必须**有意识地**更新这个摘要，并在注释里写明原因 |
| 共享测试向量 [contract/test-vectors/](../contract/test-vectors/) | 同一份样例同时喂给两边的测试：`ws-frames.json`（后端 FramesSpec + 前端 3 个测试）、`vision.json`（后端 VisionSpec + 前端 vision.test）、`message-chain.json`（后端 MessageChainSpec） | 两边对“视野怎么算”“帧长什么样”的理解不一致 |

T10 的摘要钉子值得多说一句。它的作用是**防止接口被悄悄改掉**。每次改接口，这个测试必然失败。改的人必须更新摘要，并在注释里登记原因（看注释，r32 加 `/chat/clear` 时就登记过）。Review 时看到这个摘要变了，就知道“这次提交改了接口”，要重点看。

**一键全链路：** [scripts/verify.ps1](../scripts/verify.ps1) 按顺序执行：后端测试 → 导出契约 → 前端生成 → 类型检查 → 前端测试 → 构建 → Agent 侧测试。任何一步失败就停。

---

## 1.6 演练：给消息加一个字段会发生什么

假设要给 `Message` 加一个字段 `edited: Boolean`：

1. 改后端的 `Message` case class。不改 doobie 读表的代码就**编译不过**，所以必须同时决定这个字段从哪来。数据库要加列，就得写新的迁移 `V7__…sql`。
2. `sbt test`：**ContractToolsSpec T10 失败**（摘要变了）。更新摘要并写上原因。
3. 运行 `ContractExport`：`openapi.json` 里的 `Message` 多了 `edited`。
4. 运行 `gen:api`：`generated/models/message.ts` 多了 `edited: boolean`，zod 校验器也多了这个字段。
5. `tsc -b`：前端所有**构造** `Message` 的地方（主要是测试夹具和 `dev/fixtures.ts`）**编译失败**，逼着你补上。读 `Message` 的地方不受影响，除非你开始用这个新字段。
6. 如果第 3、4 步漏做了：前端还是旧类型，编译能过；但运行时 zod 默认会**丢掉**不认识的字段，所以不会崩，只是看不到新字段。反过来，后端删了一个前端要求的字段，zod 会**拒收整个响应**，界面显示错误。这就是运行时校验的价值：**宁可明确报错，也不带着错的数据往下走**。

---

## 1.7 类型系统挡不住的地方（Review 时要人工盯）

坦白讲，这条链路有几处**不是**机械保证的：

1. **值的约束没有进入契约。** `MessageBody` 在后端要求 1–500 字，但它导出的 Schema 是普通字符串（[ChatTypes.scala#L43](../backend/src/main/scala/ahc/services/chat/objects/ChatTypes.scala#L43) 的 `Schema.schemaForString`），所以前端 zod 只检查“是字符串”。超长的正文要到服务器才会被拒，返回 `Invalid`。前端的 500 字限制是另外手写的（[ChatDock.tsx#L412](../frontend/src/pages/world/WorldPage/components/ChatDock.tsx#L412)、[useConversation.ts#L148](../frontend/src/pages/world/WorldPage/hooks/useConversation.ts#L148)）。现在两边一致，但改一边时必须记得改另一边，编译器不会提醒。
2. **提交的契约文件可能是旧的。** 没有测试去比较“仓库里的 `contract/openapi.json`”和“当前代码导出的结果”是否一致。只要按 `verify.ps1` 的顺序跑就不会出问题；但如果有人改了后端、只跑了 `sbt test` 就提交，契约文件就会落后。（T10 的摘要是对当前代码算的，所以它挡不住这种情况。）**这是一个值得补的测试。**
3. **`contract.ts` 的别名是手写的。** 比如 `getApiV1WorldInfoDefaultResponse as CommandErrorSchema`：借用了 world/info 的默认错误响应来当作通用的错误校验器。它能用，是因为所有端点的错误输出都是同一个 `CommandError.output`。但这层对应关系是人写的。
4. **业务含义不在类型里。** 比如“清空聊天记录只前进不后退”：类型只说 `upTo` 是一个序号，“只前进”是 SQL 里的 `GREATEST` 保证的（第 3 章）。这类规则要靠测试和 review。

---

## 练习（去代码里找答案）

1. 打开 [CommandError.scala](../backend/src/main/scala/ahc/shared/CommandError.scala)：`Cooldown` 和 `RateLimited` 都是 429，前端怎么区分它们？（提示：看 JSON 里的哪个字段。）
2. 在 [validators.ts](../frontend/src/generated/validators.ts) 里搜索 `postApiV1ChatClearBody`，对照 [Requests.scala](../backend/src/main/scala/ahc/services/chat/objects/Requests.scala) 里的 `ClearRequest`，逐个字段对一下。
3. 在 [ContractToolsSpec.scala#L507-L510](../backend/src/test/scala/ahc/ContractToolsSpec.scala#L507) 的注释里，摘要被重新钉过几次？各是因为什么？
4. 思考：1.7 第 2 条说的“契约文件可能是旧的”，你会怎样写一个测试来防止它？
