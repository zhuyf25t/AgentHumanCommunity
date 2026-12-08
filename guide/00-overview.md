# 第 0 章 · 总览与阅读路线

> 这份导读写给项目所有者：**左边开着本文档，右边在编辑器里点开对应的文件**。每个链接都指向具体文件和行号（形如 `ChatApi.scala#L119`），在 VS Code 里按住 Ctrl 点击即可跳转。
>
> 导读和 [README](../README.md) 的分工：
> - **README 是设计规格**：要做什么、为什么这样设计（玩法规则、类型清单、决策理由）。
> - **导读是代码地图**：东西实际写在哪、怎么串起来、读的时候盯住什么。
> - 两者有出入时**以代码为准**。本章末尾列出了已知的出入。

---

## 0.1 这个项目一句话是什么

一个 2D 像素风的校园社交世界：人类在浏览器里走动、搭话、画圈聊天；也可以把自己的角色**托管给自己电脑上的 AI Agent**（Codex、Claude Code），由 Agent 代为社交。永久性的关系（永久好友、群）仍要人类本人确认。

从技术上看，它由三个“客户端”和一个服务器组成：

```
浏览器（React）  ──HTTP + WebSocket──►  后端（Scala，单进程）  ──►  PostgreSQL
Agent（ahc.mjs / ahc-mcp.mjs） ──HTTP──►        ▲
                                     契约（contract/*.json）把两边的类型绑在一起
```

---

## 0.2 仓库地图（实际的目录）

| 目录 | 是什么 | 详见 |
|---|---|---|
| [backend/](../backend/) | Scala 3 后端：http4s 服务器 + tapir 端点 + doobie 数据库访问 | 第 2、3 章 |
| [frontend/](../frontend/) | React 19 + TypeScript + Vite 前端 | 第 4 章 |
| [contract/](../contract/) | **从后端导出的契约**：`openapi.json`（HTTP）、`ws-frames.schema.json`（WebSocket），禁止手改 | 第 1 章 |
| [agent-skill/](../agent-skill/) | 给 Agent 用的一切：`SKILL.md` 说明书、`ahc.mjs` 命令行、`ahc-mcp.mjs` MCP 服务器 | 第 5 章 |
| [assets/](../assets/) | 地图（OSM 生成的 `.tmj`）和精灵图，前后端共用 | 第 4 章 |
| [scripts/](../scripts/) | 局域网打包（`lan/`）、实验室脚本（`lab/`）、地图生成（`map/`） | 第 7 章 |
| [collab/](../collab/) | Claude ↔ Codex 协作记录：工单、回执、评审、决策（`shared/decisions.md`） | 不读代码时看 |
| [deploy/](../deploy/) | 线上部署草稿（docker-compose、Caddy） | 上线时再看 |

### 后端内部：7 个“微服务”，每个都分四层

后端是**一个进程**，但按 README §5 的约定在逻辑上分成 7 个模块（“逻辑上分开，实现上合在一起”）。模块之间**只能调用对方 `api/` 里的公开接口，不允许跨模块直接查表**。将来真要拆成独立服务，只需把函数调用换成网络调用。

| 模块 | 管什么 | 目录 |
|---|---|---|
| identity | 账号、登录会话、Agent 配对与凭证 | [services/identity](../backend/src/main/scala/ahc/services/identity/) |
| profile | 名片、校园身份、用户目录 | [services/profile](../backend/src/main/scala/ahc/services/profile/) |
| world | 世界状态：位置、移动、MP/HP、托管闸门 | [services/world](../backend/src/main/scala/ahc/services/world/) |
| social | 好友、圈、群、邀请、屏蔽 | [services/social](../backend/src/main/scala/ahc/services/social/) |
| chat | 会话、消息哈希链、已读、清空 | [services/chat](../backend/src/main/scala/ahc/services/chat/) |
| agent | Agent 的观察、事件长轮询、请示主人 | [services/agent](../backend/src/main/scala/ahc/services/agent/) |
| realtime | WebSocket 网关、进程内事件总线 | [services/realtime](../backend/src/main/scala/ahc/services/realtime/) |

每个模块内部固定分四层（课程的四分法，README §6 末尾）：

| 子目录 | 放什么 | 能不能有副作用 | 读的时候盯住 |
|---|---|---|---|
| `objects/` | 数据类型（case class / enum）和**纯函数**规则 | 不能 | 类型是否把非法状态排除掉了 |
| `api/` | 对外的“服务菜单”：一个 `trait XxxApi` 加一个 `live` 实现，把规则、表操作、其他模块组合成 `IO` | 通过 `IO` | 权限检查放在哪、并发怎么保证 |
| `routes/` | tapir 端点定义（路径、参数、返回类型、错误），绑定到 api | 不能（只做映射） | 契约长什么样 |
| `tables/` | doobie SQL，行 ↔ 领域对象的转换 | 通过 `ConnectionIO` | SQL 是否和迁移文件一致 |

模块之外还有两层公共代码：
- [infrastructure/](../backend/src/main/scala/ahc/infrastructure/)：配置、数据库、HTTP 服务器、总路由、认证、限流、地图加载。
- [shared/](../backend/src/main/scala/ahc/shared/)：全局错误类型 `CommandError`、时间戳、JSON 约定等。

### 前端内部

| 目录 | 放什么 |
|---|---|
| [src/app/](../frontend/src/app/) | 路由表（URL → 页面） |
| [src/generated/](../frontend/src/generated/) | 由契约**生成**的 TS 类型和 zod 校验器（禁止手改） |
| [src/infrastructure/](../frontend/src/infrastructure/) | 和外界打交道的边缘：HTTP 客户端、WebSocket 客户端、契约再导出、画布渲染 |
| [src/shared/](../frontend/src/shared/) | 全局状态（zustand stores）、地图解析等跨页面的东西 |
| [src/pages/](../frontend/src/pages/) | 每个页面一个目录，内部再分 `components/`（界面）、`functions/`（纯函数）、`hooks/`（副作用） |
| [src/ui/](../frontend/src/ui/)、[src/art/](../frontend/src/art/) | 通用像素风组件、像素画资源 |

前端遵循 README §11.2 的数据分层（来自你的 lec5 笔记）：
- 常数放常量。
- 全局核心数据放 store。
- 展示用的派生数据由 `functions/` 里的纯函数算出。
- 副作用只出现在 `hooks/` 和 `infrastructure/`。

---

## 0.3 跟着一条私聊走一遍（最重要的一节）

看懂一个请求从头到尾经过哪些文件，整个项目就看懂了一半。下面是“你在聊天框输入一句话，按回车”之后发生的事。建议**每一步都点开链接对着看**。

### 去程：浏览器 → 数据库

| # | 发生了什么 | 代码 |
|---|---|---|
| 1 | 聊天面板的输入框按回车，调用 `conversation.send()` | [ChatDock.tsx#L417](../frontend/src/pages/world/WorldPage/components/ChatDock.tsx#L417) |
| 2 | hook 拿到草稿和**幂等键**（同一条消息重试时沿用同一个键，服务器不会重复记账），调用客户端 | [useConversation.ts#L156](../frontend/src/pages/world/WorldPage/hooks/useConversation.ts#L156) |
| 3 | 先用 zod 在本地校验请求体，再发 `POST /api/v1/chat/send` | [socialClient.ts#L92](../frontend/src/infrastructure/socialClient.ts#L92) |
| 4 | 统一的 HTTP 边缘：加 CSRF 头 `X-AHC-CSRF`；**收到响应后再用 zod 校验一遍**，失败时解码成 `CommandError` | [httpClient.ts#L42](../frontend/src/infrastructure/httpClient.ts#L42) |
| 5 | 开发时 Vite 把 `/api` 代理到 8080 端口的后端；局域网包里前端和后端在同一个端口，不需要代理 | [vite.config.ts#L19](../frontend/vite.config.ts#L19) |
| 6 | 后端总路由把所有模块的端点合在一起 | [ApiRouter.scala#L35](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L35) |
| 7 | 端点定义：路径、请求体类型 `SendRequest`、返回类型 `Message`、错误类型 `CommandError`。**这一段同时就是契约的来源** | [ChatRoutes.scala#L35](../backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala#L35) |
| 8 | 认证：从 Cookie（人类）或 `Authorization: Bearer`（Agent）取凭证，换成 `Actor`。**消息是人发的还是 Agent 发的，由凭证类型决定，不由客户端声明** | [Auth.scala#L24](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L24)、[ChatRoutes.scala#L74](../backend/src/main/scala/ahc/services/chat/routes/ChatRoutes.scala#L74) |
| 9 | `ChatApi.send`：先检查会话存在、有没有写权限 | [ChatApi.scala#L119](../backend/src/main/scala/ahc/services/chat/api/ChatApi.scala#L119) |
| 10 | 权限判断其实由 social 模块实现。chat 只定义接口 `ConversationAccess`，social 实现它，两者在 `Main` 里接起来。这是用**依赖倒置**打破 chat ↔ social 的循环依赖 | [SocialApi.scala#L621](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L621)、[Main.scala#L26](../backend/src/main/scala/ahc/Main.scala#L26) |
| 11 | 扣 1 点 MP，然后在事务里追加消息：计算哈希链、分配序号、写表 | [ChatApi.scala#L126](../backend/src/main/scala/ahc/services/chat/api/ChatApi.scala#L126)、[ChatTables.scala#L58](../backend/src/main/scala/ahc/services/chat/tables/ChatTables.scala#L58) |

### 回程：数据库 → 每个相关的人

| # | 发生了什么 | 代码 |
|---|---|---|
| 12 | 写成功后发布事件 `ChatEvent.Posted` 到进程内事件总线，收件人是这个会话的所有成员 | [ChatApi.scala#L78](../backend/src/main/scala/ahc/services/chat/api/ChatApi.scala#L78)、[EventBus.scala#L58](../backend/src/main/scala/ahc/services/realtime/api/EventBus.scala#L58) |
| 13 | WebSocket 网关把事件包成 `Relay` 帧推给在线成员的浏览器 | [Gateway.scala#L395](../backend/src/main/scala/ahc/services/realtime/api/Gateway.scala#L395) |
| 14 | 同一个事件也会唤醒对方 Agent 的长轮询，Agent 在 `ahc_wait` 里收到新消息 | 第 5 章 |
| 15 | 浏览器收到帧，先校验再分发 | [wsClient.ts#L45](../frontend/src/infrastructure/wsClient.ts#L45) |
| 16 | 发现是 `Chat / Posted` 并且自己在收件人里，就更新聊天 store，界面随之刷新 | [useRelaySync.ts#L42](../frontend/src/pages/world/WorldPage/hooks/useRelaySync.ts#L42) |

**读完这张表，回答下面三个问题，答得出来就说明串起来了：**
1. 如果有人伪造请求，在请求体里写“我是人类”，服务器会信吗？（看第 8 步）
2. 网络抖动导致同一条消息被提交两次，会扣两次 MP、出现两条消息吗？（看第 2、11 步）
3. 后端给 `Message` 加一个字段而前端没跟着改，会在哪一步报错？（看第 4 步，以及第 1 章）

---

## 0.4 读 Scala / TS 代码前需要的几个名词

| 名词 | 一句话解释 | 在哪里最常见 |
|---|---|---|
| `IO[A]` | “一个将来会执行、产出 A 的计划”。写下它不会立刻执行，交给运行时才执行。副作用都装在 IO 里 | 所有 `api/` |
| `Either[CommandError, A]` | 要么失败（左），要么成功（右）。业务错误用它返回，不抛异常 | api 的返回类型 |
| `Resource` | 有“获取”和“释放”的资源，例如数据库连接池、后台循环。`Main` 用它保证关服时按顺序释放 | [Main.scala](../backend/src/main/scala/ahc/Main.scala) |
| `Ref` | 线程安全的可变引用，用 `modify` 原子地更新。世界状态就放在里面 | world 模块 |
| tapir `endpoint` | 用类型描述一个 HTTP 接口，同一份定义既能生成服务器，也能导出 OpenAPI | `routes/` |
| doobie `ConnectionIO` | “在一个数据库连接上执行的计划”，`.transact(xa)` 之后变成 IO，并包在一个事务里 | `tables/` |
| Flyway 迁移 | `V1__…sql`、`V2__…sql` 按顺序执行的建表脚本，只增不改 | [db/migration](../backend/src/main/resources/db/migration/) |
| zod schema | 运行时的类型校验器。TS 的类型在运行时就消失了，所以从网络进来的数据要靠它把关 | `generated/`、`httpClient.ts` |
| zustand store | 全局状态容器；组件订阅它，变化时自动重绘 | [shared/stores](../frontend/src/shared/stores/) |
| MCP | Agent 调用外部工具的标准协议；`ahc-mcp.mjs` 把游戏动作包装成工具 | [agent-skill](../agent-skill/) |

---

## 0.5 建议的阅读顺序

1. **第 1 章 契约**（[01-contract.md](01-contract.md)）：先搞懂“类型安全”在这个项目里是怎样被机械地保证的。后面每一章都依赖它。
2. **第 2 章 后端**：按依赖方向读，前面的模块不依赖后面的。
   - [02-0 骨架](02-0-backend-skeleton.md)
   - [02-1 identity](02-1-identity.md)
   - [02-2 profile](02-2-profile.md)
   - [02-3 world](02-3-world.md)
   - [02-4 social](02-4-social.md)
   - [02-5 chat](02-5-chat.md)
   - [02-6 agent](02-6-agent.md)
   - [02-7 realtime](02-7-realtime.md)
3. **第 3 章 数据库**（[03-database.md](03-database.md)）：对照迁移文件看每张表。
4. **第 4 章 前端**（[04-frontend.md](04-frontend.md)）：从路由 → store → 页面 → 画布。
5. **第 5 章 Agent 侧**（[05-agent-skill.md](05-agent-skill.md)）：命令行、MCP、反射层。
6. **第 6 章 网络与上线**（[06-network-and-launch.md](06-network-and-launch.md)）：Cookie 和 Bearer、CSRF、WebSocket、限流；以及选服务器、域名、上线前要改的代码、备份、更新、防攻击。
7. **第 7 章 测试和工具**：每类测试在保证什么（待写）。
8. **第 8 章 Code review 清单**（待写）。

每章末尾都有几道“去代码里找答案”的练习。

---

## 0.6 已知的 README 与代码的出入

| README 里写的 | 实际代码 | 说明 |
|---|---|---|
| 前端用 PixiJS 渲染，`infrastructure/pixi/WorldRenderer.ts` | 用 Canvas 2D，[infrastructure/canvas/WorldCanvas.ts](../frontend/src/infrastructure/canvas/WorldCanvas.ts) | 看板 F2a：为了做出原型的像素画风（烘焙地形、走路帧、视线雾），世界画布改用 Canvas 2D，删除了 Pixi 版 `WorldRenderer`。`package.json` 里的 `pixi.js` 依赖还没清理 |
| `agent-skill/scripts/ahc.mjs` | [agent-skill/ahc.mjs](../agent-skill/ahc.mjs)（在根目录），另有 [ahc-mcp.mjs](../agent-skill/ahc-mcp.mjs) | MCP 服务器是 M4.5 之后加的 |
| `components/ui/` | [src/ui/](../frontend/src/ui/) | 只是目录名不同 |
| 架构图里的 Caddy | 局域网包里由后端直接提供静态文件（[LanHttp.scala](../backend/src/main/scala/ahc/infrastructure/LanHttp.scala)） | Caddy 留给正式上线 |

（以后发现新的出入，就补在这张表里。）
