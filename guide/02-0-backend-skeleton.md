# 第 2.0 章 · 后端骨架：启动、装配、中间件

> 这一节讲 7 个模块**之外**的代码：程序怎么启动，模块怎么接在一起，一个 HTTP 请求进门之后先过哪几道关。
>
> 对应 README：§5（总体架构）、§13.2（网络攻击与滥用）、§14（部署）。

---

## 2.0.1 入口：Main.scala，自上而下读一遍

[Main.scala](../backend/src/main/scala/ahc/Main.scala) 只有不到 100 行，是**理解整个后端最好的起点**。它在一个 `for … yield` 里依次装配所有东西。每一行 `x <- …` 都是一个 `Resource`：启动时按顺序获取，关服时按**相反**顺序释放。

| 行 | 装配的东西 | 说明 |
|---|---|---|
| [#L51](../backend/src/main/scala/ahc/Main.scala#L51) | 地图 | 局域网包用打包进 jar 的地图，开发时从 `assets/map/` 读 |
| [#L52-L53](../backend/src/main/scala/ahc/Main.scala#L52) | 数据库 | 局域网包会自己起一个嵌入式 PostgreSQL（[LanDatabase.scala](../backend/src/main/scala/ahc/infrastructure/LanDatabase.scala)），开发时连外部的库；然后建连接池 + 跑 Flyway 迁移（[Database.scala](../backend/src/main/scala/ahc/infrastructure/Database.scala)） |
| [#L54](../backend/src/main/scala/ahc/Main.scala#L54) | 事件总线 | 进程内的发布/订阅，模块之间靠它广播事件（2.7 节） |
| [#L55](../backend/src/main/scala/ahc/Main.scala#L55) | world | 世界状态在内存里；释放时（关服）把所有角色位置写回数据库 |
| [#L56-L59](../backend/src/main/scala/ahc/Main.scala#L56) | 后台循环：快照 | 每 30 秒把世界状态写回数据库一次，防止崩溃时丢太多 |
| [#L60-L63](../backend/src/main/scala/ahc/Main.scala#L60) | 后台循环：移动 | **每 100 毫秒推进一次**所有正在走路的角色（服务器的 10Hz tick） |
| [#L65](../backend/src/main/scala/ahc/Main.scala#L65) | realtime 网关 | WebSocket 连接管理 |
| [#L66-L68](../backend/src/main/scala/ahc/Main.scala#L66) | identity、chat、social | chat 和 social 互相需要，用 `Deferred` 先占位再接上（见下） |
| [#L69-L72](../backend/src/main/scala/ahc/Main.scala#L69) | 后台循环：圈 | **每秒**检查一次圈：走进圈的人加入、成形超时、人走光散场、长期无人说话过期（[SocialApi.scala#L575](../backend/src/main/scala/ahc/services/social/api/SocialApi.scala#L575)） |
| [#L73-L75](../backend/src/main/scala/ahc/Main.scala#L73) | profile、agent | agent 是最后装的，因为它要读几乎所有其他模块 |
| [#L76-L84](../backend/src/main/scala/ahc/Main.scala#L76) | 限流器 | 每 60 秒清理一次已经补满的令牌桶并记录统计 |
| [#L85-L87](../backend/src/main/scala/ahc/Main.scala#L85) | HTTP 服务器 | 把所有模块交给 `ApiRouter`，启动 Ember 服务器 |

**chat ↔ social 的环是怎么解开的**（[#L26-L45](../backend/src/main/scala/ahc/Main.scala#L26)）：
- chat 需要问“这个人能不能在这个会话里说话”，答案由 social 决定（好友关系、圈成员）。
- social 创建圈时又需要 chat 去建会话、发系统消息。
- 解法：chat 只依赖一个**接口** `ConversationAccess`，不依赖 social 本身。
  1. `Main` 先造一个“空壳”实现，它内部等待一个 `Deferred`（可以理解为“将来才会被填上的格子”）。
  2. 用空壳造出 chat，再用 chat 造出 social。
  3. 最后把 social 的真实实现填进格子：`ready.complete(social.access)`。
- 这就是 README §5 说的**依赖倒置**。

---

## 2.0.2 配置：AppConfig

[AppConfig.scala](../backend/src/main/scala/ahc/infrastructure/AppConfig.scala) 把环境变量变成一个强类型的配置对象。**本地和线上的差异只能出现在这里。**

| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `AHC_HTTP_HOST` / `AHC_HTTP_PORT` | `127.0.0.1:8080`（局域网包是 `0.0.0.0:8765`） | 监听地址 |
| `AHC_DB_URL` / `_USER` / `_PASSWORD` | 本机 5432 的 `ahc` 库 | 数据库 |
| `AHC_PUBLIC_ORIGIN` | `http://localhost:5173` | 网页的来源地址，WebSocket 握手时用来校验 Origin |
| `AHC_COOKIE_SECURE` | `false` | 线上 HTTPS 时必须设为 `true`（局域网模式强制为 false） |
| `AHC_RATE_UNAUTH_PER_MIN` | `10` | 未登录请求每分钟的限额（测试台调到 600） |

两个小细节：
- 解析失败时直接让启动失败，不带着错误的配置跑起来。
- `DbConfig.toString` 把密码打成 `***`，防止它出现在日志里。

---

## 2.0.3 一个 HTTP 请求进门要过的关

装配在 [ApiRouter.configured](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L72)。从外到内是：

```
请求
 └─ LanHttp.guard          只在局域网模式：Host 必须是本机或局域网地址；带 Origin 头时，Origin 必须和 Host 一致
     └─ RateLimit.unauthenticated   注册、登录、配对这三个不需要登录的 POST，按对端 IP 限流
         └─ Csrf           所有 /api 写请求必须带 X-AHC-CSRF: 1
             └─ 路由分发：WebSocket /ws  |  tapir 端点  |  （局域网）静态网页文件
                 └─ 端点的 securityIn(Auth.credentials) → Auth.authenticate → Actor
                     └─ 业务逻辑（模块的 api）
```

### ① CSRF 守卫：[Csrf.scala](../backend/src/main/scala/ahc/infrastructure/Csrf.scala)

只有 20 行。所有 `POST/PUT/PATCH/DELETE` 且路径以 `/api` 开头的请求，必须带请求头 `X-AHC-CSRF: 1`，否则直接返回 403 `Forbidden("csrf")`，**连请求体都不读**。

为什么一个固定值的头就能防 CSRF？
- 恶意网站可以让你的浏览器带着你的 Cookie 发表单请求，但**不能**加自定义请求头。
- 跨站加自定义头需要 CORS 预检，而我们的服务器不会放行。
- 第 6 章会详细讲。

### ② 限流：[RateLimiter.scala](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala)

用的是**令牌桶**算法：每个调用者有一个桶，每秒补充 `rate` 个令牌，最多装 `burst` 个，每个请求拿走一个，桶空了就返回 `RateLimited(retryAfterMs)`。默认参数（[#L22-L26](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L22)）：

| 谁 | 按什么分桶 | 每秒补充 | 桶容量 |
|---|---|---|---|
| Agent | 账号 + 凭证种类 | 1 | 5 |
| 人类 | 账号 + 凭证种类 | 5 | 40 |
| 未登录（只限注册、登录、配对三个接口，[#L161-L165](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L161)） | 对端 IP | 10/60（每分钟 10 个） | 10 |

账号的桶在认证时扣（[Auth.scala#L31-L38](../backend/src/main/scala/ahc/infrastructure/Auth.scala#L31)），IP 的桶在请求刚进门时扣（[RateLimiter.scala#L172](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala#L172)），连 CSRF 检查都还没做。

同一个账号的人类请求和 Agent 请求**分开计数**，所以 Agent 刷屏不会挤占主人自己的操作。

### ③ 认证：[Auth.scala](../backend/src/main/scala/ahc/infrastructure/Auth.scala)

这是**全项目最重要的一个文件**，详见下一节 2.1。这里先记住结论：业务代码**从不接触**原始的 Cookie 或 Token 字符串，只拿到一个 `Actor`（账号 + 凭证种类）。

### ④ 请求格式错误：统一翻译成 `Invalid`

tapir 解析 JSON 或查询参数失败时，默认的报错格式不统一。[ApiRouter.scala#L42-L65](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L42) 把它们全部翻译成 `CommandError.Invalid(字段, 原因)`，前端和 Agent 只需要处理一种格式。

[#L78](../backend/src/main/scala/ahc/infrastructure/ApiRouter.scala#L78) 的 `.serverLog(None)` 关掉了 tapir 默认的解码日志，因为那些日志可能带上原始请求体或 Cookie。

---

## 2.0.4 局域网包是什么

[LanMain.scala](../backend/src/main/scala/ahc/LanMain.scala) 是另一个入口，用来打出“一个文件就能玩”的 jar（`scripts/lan/build.ps1`）：
- 自带嵌入式 PostgreSQL，不需要另外装数据库。
- 前端打包后的网页文件也装在 jar 里，由 [LanHttp.scala](../backend/src/main/scala/ahc/infrastructure/LanHttp.scala) 直接提供。所以不需要 Vite，也不需要 Caddy。
- 用 `LanHttp.guard` 拦住其他网站发来的跨站请求：只接受 Host 为本机或私有 IPv4 地址（10.x、172.16–31.x、192.168.x）的请求，并且 Origin（如果有）必须和 Host 相同。注意它检查的是请求头，不是对端 IP。
- 启动后打印“把这个地址发给朋友”（[Main.scala#L88-L95](../backend/src/main/scala/ahc/Main.scala#L88)）。

我们的测试台（`C:\AHC-Lab`）跑的就是这个 jar，端口 8080。开发时 Vite 在 5173 端口，把 `/api` 和 `/ws` 代理过去。

---

## Review 时盯住什么

- **新加的后台循环**有没有 `handleErrorWith`？没有的话，一次异常就会让这个循环永久停掉（参考 [#L56-L58](../backend/src/main/scala/ahc/Main.scala#L56) 的写法：记日志，下一轮重试）。
- **新加的模块**有没有在 `ApiRouter.endpoints` 和 `serverEndpoints` 两处都登记？只登记一处，要么契约里没有，要么服务器不响应。
- **新的配置项**是不是只从 `AppConfig` 读？有没有地方偷偷 `sys.env`？
- **日志**里会不会出现密码、Token、配对码？（`toString` 是否已脱敏）

## 练习

1. 关服时，“写回所有角色位置”和“停掉 HTTP 服务器”哪个先发生？为什么这个顺序是对的？（提示：`Resource` 按获取的相反顺序释放。）
2. 一个没带 `X-AHC-CSRF` 头的 `GET /api/v1/chat/inbox` 会被拦吗？为什么 GET 不需要？
3. 在 [RateLimiter.scala](../backend/src/main/scala/ahc/infrastructure/RateLimiter.scala) 里找到 `retryAfterMs` 是怎么算出来的。
