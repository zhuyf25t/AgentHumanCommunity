# 045 r1 · A2 后端测试墙钟分类

以 031 工单派发提交 `2890d96` 的父提交 `6d936719fcab603a393078c77d3e847d4a6f6957` 为基线，以 045 领取提交 `887517b6302499c94ea8838fe3bc07617f09e399` 为审查终点。用下列命令枚举文件，逐例查看测试体、夹具、时钟来源及原工单行为规格。表中源码行号均对应领取提交。

```text
git diff --name-status 6d936719fcab603a393078c77d3e847d4a6f6957 887517b6302499c94ea8838fe3bc07617f09e399 -- backend/src/test
```

差异涉及 **22 个 Spec**（13 个新增、9 个修改）。整套逐例覆盖 **273 个注册用例**，其中新增归入 `Load` **5 个**，已有 `Load` **3 个**，保留普通测试 **265 个**。按同一范围查看 031 实现提交的父提交到领取提交，得到相同文件集合。

分类遵循 030 §2、045 §2 及 D-034。真实耗时是场景明定的通过条件时，整个用例归入 `Load`，包括其中的功能断言。短周期轮询、收帧、并发协调等通用防挂起界限标作功能等待保护。手动推进的领域时钟、`TestControl` 虚拟时钟、数据库持久化时间戳分别按各自语义判定。

五个新标签都位于混合用例，分别覆盖 `EventBusSpec` E2、`GateSpec` G16、`AgentAvatarSpec` L13、`MoveToSpec` M19、`RelaySpec` 中的一秒送达 E12。`GatewaySpec` C5/C6、`WorldSpec` C1 和 C5 已有标签。

判定参考 [030 §2](../../../tickets/030_qa-infra_isolate-load-tests.md)、[030 r1 分类](../030/r1-classification.txt)、[045 §2](../../../tickets/045_qa-infra_tag-new-wallclock-tests.md)、[D-034](../../../shared/decisions.md)。

## ContractSchemaSpec

源文件 `backend/src/test/scala/ahc/ContractSchemaSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L60 | S1 every array and map property is required | 不归入 · 功能 | 数组及映射属性在 OpenAPI/AsyncAPI 的 required 列表中。 |
| L68 | S2 list all integer properties by document and schema | 不归入 · 功能 | 枚举契约里的整数字段及其所在 schema。 |
| L97 | 017 S1 no operation advertises anonymous access through an empty security requirement | 不归入 · 功能 | 检查 OpenAPI 安全声明没有通过空对象暴露匿名访问。 |
| L106 | 017 S2 components declare exactly the session cookie and agent bearer schemes | 不归入 · 功能 | 检查 OpenAPI 只声明会话 Cookie 与 Agent Bearer 两种方案。 |
| L115 | 017 S3 every operation using Auth.credentials requires either cookie or bearer in order | 不归入 · 功能 | 检查双凭证端点的安全方案与顺序。 |
| L127 | 017 S4 public world info and session lifecycle operations omit security | 不归入 · 功能 | 检查公共操作及会话操作省略安全声明，改动覆盖新增的 agent/tools。 |
| L140 | 017 S5 all other fields structurally match the original Tapir OpenAPI document | 不归入 · 功能 | 比较其余 OpenAPI 字段和 Tapir 原始导出结构。 |

## ContractToolsSpec

源文件 `backend/src/test/scala/ahc/ContractToolsSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L86 | T1 export twice to an isolated directory and keep sorted tools and one final LF | 不归入 · 功能 | 隔离目录导出两次并核对字节、工具顺序和末尾 LF。 |
| L102 | T2 manifest members correspond one-to-one with agent-tool endpoints | 不归入 · 功能 | 比对工具清单与带 agent-tool 的端点集合。 |
| L119 | T3 session lifecycle, human-only operations and agent/tools are excluded and untagged | 不归入 · 功能 | 检查会话、人类专用端点及 agent/tools 的清单排除与标签。 |
| L161 | T4 fields are ordered and each tool preserves endpoint metadata and explicit nulls | 不归入 · 功能 | 核对字段顺序、端点元数据以及显式 null。 |
| L234 | T5 input and output references resolve to exactly the reachable OpenAPI schemas | 不归入 · 功能 | 遍历请求与响应引用并核对可达 schema 集合。 |
| L249 | T6 error statuses and kinds follow OpenAPI, credentials and the gate | 不归入 · 功能 | 比对 OpenAPI、认证和闸门相应的错误码及错误种类。 |
| L272 | T7 tool names omit path parameters and append the method to non-GET collisions | 不归入 · 功能 | 检查路径参数及重名时的工具命名规则。 |
| L289 | T8 review every tool description against D1–D7 | 不归入 · 功能 | 逐项核对工具描述包含 D1–D7 的约束。 |
| L417 | T9 ApiRouter returns the exported bytes to anonymous, closed-gate Agent and invalid Bearer callers | 不归入 · 功能 | 各类身份请求得到完全相同的导出字节。 |
| L450 | T10 OpenAPI adds only the public GET agent/tools and changes only existing operation text since 032 | 不归入 · 功能 | 将 OpenAPI 结构及差异与 032 基线比对。 |

## RateLimitHttpSpec

源文件 `backend/src/test/scala/ahc/infrastructure/RateLimitHttpSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L192 | R10 ten barrier-released Agent me requests get five 200s and five RateLimited JSON responses | 不归入 · 受控时间 | 冻结令牌桶时钟后同时放行十个请求，核对 5 个 200、5 个 429 和 Retry-After。 |
| L203 | R11 a closed gate returns five 423s then five 429s and all ten requests refresh seen | 不归入 · 受控时间 | 手动推进在场时钟而固定限流时钟，验证 423、429 及逐请求刷新 seen。 |
| L224 | R12 a Human-only endpoint returns five humanOnly errors before the Agent bucket rejects | 不归入 · 受控时间 | 固定限流时钟，验证五次 humanOnly 403 后才被令牌桶拒绝。 |
| L233 | R13 thirty missing, invalid or revoked credentials return 401 without a bucket or seen write | 不归入 · 受控时间 | 固定时钟下检查三类无效凭证都返回 401 且不写桶或 seen。 |
| L252 | R14 pairing attempts share one socket-host bucket despite source ports and forwarded headers | 不归入 · 受控时间 | 固定令牌桶时钟，核对源端口和转发头没有拆分同一 socket host 的桶。 |
| L270 | R15 register, login and pair share the unknown peer bucket before CSRF and body decoding | 不归入 · 受控时间 | 固定令牌桶时钟，核对未知来源共享桶及限流与 CSRF、解码的次序。 |
| L289 | R16 world info, tools and WebSocket upgrades remain available after the peer bucket is exhausted | 不归入 · 受控时间 | 固定令牌桶时钟，耗尽后核对公开读取与 WebSocket 升级绕过该桶。 |
| L314 | R17 a real observe waiting across polling ticks consumes one Agent token and wakes on an invitation | 不归入 · 功能等待保护 | L328、L331、L336 的 10s 只保护轮询队列与完成信号；手动推进限流及领域时钟到 400 ms，按令牌、挂起与邀请唤醒结果判定。 |
| L367 | R18 a Human first load and 60 seconds of browser polling all get 200 | 不归入 · 受控时间 | L378–385 手动设定两只 Ref 时钟模拟 0–60 秒，检查 84 个 HTTP 响应都是 200。 |

## RateLimiterSpec

源文件 `backend/src/test/scala/ahc/infrastructure/RateLimiterSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L39 | R1/R2 Agent burst is five and fractional refill admits a request exactly at 1000 ms | 不归入 · 受控时间 | 手动设定 999/1000 ms，核对 Agent 初始 5 个令牌与精确补充边界。 |
| L54 | R3 Human burst is twenty and refills one token in 200 ms | 不归入 · 受控时间 | 手动设定 200 ms，核对人类初始 20 个令牌与一次补充。 |
| L66 | R4 IP burst is ten and refills one token in 6000 ms | 不归入 · 受控时间 | 手动设定 6000 ms，核对 IP 初始 10 个令牌与一次补充。 |
| L78 | R5 credential kinds, accounts and IP addresses use independent buckets | 不归入 · 受控时间 | 冻结注入时钟，核对不同凭证、账号及 IP 的桶互相独立。 |
| L99 | R6 twenty barrier-released takes admit exactly five requests for one Agent | 不归入 · 受控时间 | 冻结注入时钟并同时释放 20 个请求，只核对恰好五次成功。 |
| L110 | R7 one hundred rejected takes preserve fractional refill | 不归入 · 受控时间 | 手动设定 500/1000 ms，核对拒绝请求没有丢失分数令牌。 |
| L125 | R8 prune removes full buckets and preserves the behavior of full and partial buckets | 不归入 · 受控时间 | 手动推进时钟后核对修剪删除满桶并保留部分桶行为。 |
| L151 | R9 capacity prunes synchronously, rejects a new key when still full and preserves existing keys | 不归入 · 受控时间 | 按手动时刻填充与清理桶，核对新键的容量拒绝及旧键保留。 |

## AgentSpec

源文件 `backend/src/test/scala/ahc/services/agent/AgentSpec.scala`。

所有用例经 `scenario` 注册（L287–288），`TestControl.executeEmbed` 控制 `IO.sleep`、`IO.monotonic` 及四分钟保护。测试可运行真实数据库操作，计时断言使用虚拟调度时间。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L297 | O1 open Agent receives self, the 33 by 21 view, and the full legend | 不归入 · 功能 | 核对响应中的角色自身、33×21 视野以及图例。 |
| L312 | O2 Human gets 403, a gated Agent gets 423 without applying ack, and an invalid token gets 401 | 不归入 · 受控时间 | 检查 403/423/401 和拒绝请求不应用 ack，测试内 sleep 由 TestControl 驱动。 |
| L336 | O3 invalid integer and out-of-range observe parameters identify their fields | 不归入 · 功能 | 核对整数解析、参数范围与错误字段。 |
| L344 | O4 nearby players are filtered and distance ordered with their real cards and controllers | 不归入 · 功能 | 检查视野范围内玩家的距离顺序、卡片和控制者。 |
| L366 | O5 visible Proposed circle supplies a ToCircle invitation and P, while a distant Settled circle is hidden | 不归入 · 受控时间 | 通过虚拟 sleep 推进圈阶段，核对可见圈、邀请和图层。 |
| L392 | O6 observe inbox matches HTTP chat/inbox with exactly two unread private messages | 不归入 · 功能 | 将 observe inbox 与真实 HTTP 结果及两条未读私聊比对。 |
| L408 | O7 path encounters are returned in order and inclusive ack is idempotent | 不归入 · 受控时间 | 虚拟 tick 生成遭遇后核对顺序、包含式 ack 与重试。 |
| L426 | O8 incoming acquaintance invitation wakes a pending observe | 不归入 · 受控时间 | 虚拟 750+250 ms 注入邀请，1–1.2s 的断言使用 TestControl 的单调时间（L441）。 |
| L448 | O9 an Agent's own private message does not wake observe, while a friend's message does | 不归入 · 受控时间 | 虚拟 1450 ms 上验证自己的消息保持挂起、好友消息唤醒（L464）。 |
| L473 | O9 a system message for the account also wakes observe | 不归入 · 受控时间 | 虚拟 1050 ms 上验证系统消息唤醒和未读内容（L487）。 |
| L496 | O10 a player entering view wakes the next poll and a player leaving view does not | 不归入 · 受控时间 | 入视野在虚拟 1050–1250 ms 唤醒，离开后返回虚拟 3 秒期限（L508、L520）。 |
| L528 | O11 a move-to encounter wakes observe even after the encountered player leaves view | 不归入 · 受控时间 | 虚拟推进路径后核对遭遇唤醒、1050–1250 ms 虚拟耗时和对方已出视野（L541）。 |
| L550 | O12 quiet observe returns exactly at its deadline with current vitals | 不归入 · 受控时间 | 在虚拟 2999 ms 仍挂起，在虚拟 3 秒到期并返回最新数值（L556–564）。 |
| L572 | O13 Human takeover ends an in-flight observe immediately with HumanControl | 不归入 · 受控时间 | 虚拟 1050 ms 时接管，检查立即返回 HumanControl（L576–583）。 |
| L588 | O13 the last page's grace expiry ends an in-flight observe with NoWorldPage | 不归入 · 受控时间 | 虚拟时钟推至浏览器宽限结束，核对 NoWorldPage 和虚拟耗时（L592–600）。 |
| L606 | O13 revocation rejects the next request and the admitted observe follows gate and freshness timing | 不归入 · 受控时间 | 虚拟时钟检验已入闸的 observe 自己到期、后续吊销请求拒绝及 AgentOffline。 |
| L637 | O13 an ack admitted while the gate is open survives takeover and redelegation | 不归入 · 受控时间 | 虚拟 1050 ms 接管并重新托管，核对已受理 ack 保留（L643–653）。 |
| L657 | O14 a barrier releases two same-account requests and a different account can wait independently | 不归入 · 受控时间 | 屏障启动同账号竞争及跨账号请求，检验占位规则和另一账号虚拟 3 秒到期。 |
| L692 | O15 fiber cancellation releases the pending slot | 不归入 · 功能 | 检查取消 fiber 释放同账号等待槽，可再次 observe。 |
| L705 | O15 snapshot assembly failure releases the pending slot | 不归入 · 功能 | 注入一次快照异常并检查 500 后的等待槽释放。 |
| L723 | O16 a concurrent rejected ack does not delete the encounter left by the accepted ack | 不归入 · 功能 | 用受理与拒绝的并发 ack 检查遭遇尾项保留。 |
| L742 | O17 an invitation published inside baseline collection is queued before waiting starts | 不归入 · 受控时间 | 在快照组装中发布邀请，核对排队并在虚拟 1050 ms 返回（L749–760）。 |

## ViewRenderSpec

源文件 `backend/src/test/scala/ahc/services/agent/objects/ViewRenderSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L32 | O18 renders a tile-centered rectangle with fixed overlay priority | 不归入 · 受控时间 | 静态地图和固定领域时间戳用于圈阶段，验证矩形裁剪及覆盖优先级。 |
| L63 | O18 uses the default dimensions and returns the exact ten legend entries | 不归入 · 功能 | 核对默认宽高和十个图例键值。 |

## ChatSpec

源文件 `backend/src/test/scala/ahc/services/chat/ChatSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L135 | C1 three Human cookie messages link from genesis and verify over HTTP | 不归入 · 功能 | 三条 Human 消息从 genesis 起形成可经 HTTP 验证的链。 |
| L157 | C2 same account sends via cookie as Human and bearer as Agent | 不归入 · 功能 | 真实闸门开放时核对同一账号的 Human/Agent 作者类型。 |
| L175 | C3 twenty simultaneous sends produce exactly 1..20 and a verifiable persisted hash chain | 不归入 · 功能 | 并发 20 条消息按提交序号 1–20 排列且链可验证。 |
| L203 | C4 same author's retries return the original row; changed text or conversation conflicts | 不归入 · 功能 | 重试同内容得原行，修改内容或会话时冲突。 |
| L223 | C4 simultaneous first use of one author's key in two conversations yields one winner | 不归入 · 功能 | 同时使用同一幂等键跨会话仅一个获胜。 |
| L240 | C5 system post has null author_id, kind system and joins the same chain | 不归入 · 功能 | 系统消息无 author_id 并接入同一链。 |
| L260 | C6 full verification detects changed seq 2; trusted hash at 2 still verifies seq 3 | 不归入 · 功能 | 篡改第二项后检测链断裂，并核对可信起点验证。 |
| L283 | C7 descending history pages 25..16, 15..6, 5..1; default limit 20, bounds 1..50 | 不归入 · 功能 | 核对倒序历史分页、默认参数和边界。 |
| L299 | C8 markRead returns 204, never decreases and clamps to the latest sequence | 不归入 · 功能 | 核对 markRead 返回码、单调性和最大序号裁剪。 |
| L323 | C9 all four endpoints distinguish denied, missing and unauthenticated; both writes require CSRF | 不归入 · 功能 | 验证端点访问矩阵及两条写操作的 CSRF。 |
| L348 | C9 send checks Write; history, markRead and verify check Read; policy errors pass through | 不归入 · 功能 | 检查读写权限及权限错误透传。 |
| L368 | C10 HTTP send removes controls and zero-width characters; 500 code points fit, blank and 501 do not | 不归入 · 功能 | 检查清理字符及正文码点上下限。 |
| L389 | C11 persisted ordered risk flags survive history and participate in the message hash | 不归入 · 功能 | 检查风险标签的持久顺序和哈希参与。 |
| L409 | posted runs once per new player message across concurrent retries and excludes system messages | 不归入 · 功能 | 并发重试及系统消息场景检查发布钩子次数。 |
| L429 | inbox returns only readable conversations, newest first with empty last, counting own unread messages | 不归入 · 功能 | 基于消息时间的数据排序与未读计数，未限制运行耗时。 |
| L458 | M2 charge new messages only; replays and system messages are free, rejected spends leave seq unchanged | 不归入 · 功能 | 检查仅新增成功的用户消息扣费及失败对序列的影响。 |
| L504 | M2 simultaneous sends reusing the same author/key in different conversations incur one charge | 不归入 · 功能 | 并发跨会话复用键，核对仅一次扣费。 |

## IdentitySpec

源文件 `backend/src/test/scala/ahc/services/identity/IdentitySpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L127 | I1 registration creates a Human actor, a cookie and a digest-only 30-day session | 不归入 · 业务时间戳 | SQL 检查所存会话期限约为数据库 now()+720h 并核对 Cookie maxAge（L136–150），030 已按业务期限判为普通。 |
| L154 | I2 duplicate email is case-insensitive | 不归入 · 功能 | 重复邮箱按不区分大小写判断冲突。 |
| L164 | I3 duplicate handle reports a handle conflict | 不归入 · 功能 | 重复 handle 返回指定冲突。 |
| L174 | I4 malformed body and invalid email, handle, password or missing fields return Invalid | 不归入 · 功能 | 无效输入返回 Invalid。 |
| L187 | I5 correct login creates a distinct session and secure cookies when configured | 不归入 · 功能 | 核对新会话与安全 Cookie 设置。 |
| L202 | I6 wrong password and unknown email return identical Unauthenticated responses | 不归入 · 功能 | 密码错误和账号未知返回等价错误。 |
| L215 | I7 valid session authenticates me as Human without a CSRF header | 不归入 · 功能 | 核对有效 Cookie 的 Human 身份和 GET 可豁免 CSRF。 |
| L225 | I8 missing, unknown and expired sessions are unauthenticated | 不归入 · 业务时间戳 | 直接写入已过期会话并核对认证拒绝。 |
| L241 | I9 a session cookie and a bearer together return Invalid credentials | 不归入 · 功能 | 同时提供两种凭证时返回 Invalid。 |
| L249 | I10 a linked bearer authenticates the same account as Agent | 不归入 · 功能 | 检查关联的 Agent Bearer 还原为同一账号。 |
| L265 | I11 logout clears the cookie, deletes the session, and tolerates a repeated logout | 不归入 · 功能 | 核对 Cookie 清除、会话删除和登出幂等。 |
| L285 | I12 API writes require X-AHC-CSRF: 1 before routing or writing any account | 不归入 · 功能 | 缺少 CSRF 时请求被拒且无账号写入。 |

## PairingSpec

源文件 `backend/src/test/scala/ahc/services/identity/PairingSpec.scala`。

P1–P7 按表注册（L293–311），各用例的声明行对应各表项。P1、P4、P6、P8 检查数据库时间戳的领域语义。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L294 | P1 issuing a pairing code persists only its digest and a ten-minute deadline | 不归入 · 业务时间戳 | L173–186 比较签发存储的过期时间与后续 PostgreSQL now()+600s（容差 ±5s），验证业务 TTL 和摘要；签发 SQL 由同一个数据库 now() 生成期限，形式对应 030 已分类的 IdentitySpec I1。 |
| L295 | P2 issuing a replacement invalidates the previous code | 不归入 · 功能 | 重发覆盖同一账号的码，核对旧码拒绝和新码可用。 |
| L296 | P3 anonymous pairing consumes the code and authenticates its owner as Agent | 不归入 · 功能 | 验证匿名配对消耗旧码、写凭证摘要及 Agent 身份。 |
| L297 | P4 used, expired and unknown code responses are byte-identical | 不归入 · 业务时间戳 | SQL 直接改到期时间为过去，核对过期、已用和未知错误逐字节一致。 |
| L298 | P5 ten simultaneous requests consume one issued code exactly once | 不归入 · 功能 | 并发 10 次配对恰好一次成功，核对唯一凭证和摘要。 |
| L299 | P6 replacing a link invalidates its previous credential and renews paired_at | 不归入 · 业务时间戳 | 核对新旧令牌及配对记录时间更新，时间戳顺序没有等待门槛。 |
| L300 | P7 revocation is idempotent and the previous credential is invalid | 不归入 · 功能 | 验证重复吊销的幂等和旧凭证失效。 |
| L335 | P8 human sees pairing state and the database pairing timestamp | 不归入 · 业务时间戳 | 比较 HTTP 的 pairedAt 与数据库中同一记录的毫秒时间戳。 |
| L355 | P9 all three human-only routes enforce credential type before changing pairing state | 不归入 · 功能 | 验证 human-only 拒绝顺序、状态码及数据库无副作用。 |
| L391 | P10 a paired Agent can use identity/me and profile/directory | 不归入 · 功能 | 检查配对后的 Agent 在适当闸门状态可读 me 和 directory。 |
| L407 | P11 all three pairing POSTs reject a missing CSRF header without writing | 不归入 · 功能 | 没有 CSRF 时拒绝三项 POST 且保持数据库状态。 |
| L431 | P12 logs emitted during P1–P7 contain no pairing-code or bearer-token plaintext | 不归入 · 业务时间戳 | 核对日志不含明文，未单独运行 P1–P7 时会补跑（L314–318）；P1 的业务 TTL 判定也在补跑中原样执行。 |
| L435 | P13 deleting a test account cascades its active link and outstanding pairing code | 不归入 · 功能 | 删除账号后核对关联码和凭证的级联清除。 |

## ProfileSpec

源文件 `backend/src/test/scala/ahc/services/profile/ProfileSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L121 | P1 all three profile endpoints require authentication | 不归入 · 功能 | 三条资料路由均要求认证。 |
| L132 | P2 another member can read the derived default face without creating a card row | 不归入 · 功能 | 读取另一成员得到默认卡片且不建行。 |
| L143 | P3 repeated PUT replaces one card and advances updated_at; GET reads the saved face | 不归入 · 业务时间戳 | 检查覆盖已有卡片和数据库 updated_at 的顺序，无完成时限。 |
| L165 | P4 excess and duplicate tags return Invalid(tags) and preserve the saved card | 不归入 · 功能 | 不合法标签返回错误且保留已存资料。 |
| L182 | P5 invalid displayName, bio and sprite each return Invalid(body) | 不归入 · 功能 | 验证无效名称、简介和精灵。 |
| L189 | P6 PUT without CSRF is forbidden and does not insert a card | 不归入 · 功能 | 无 CSRF 的写请求被拒且不插入。 |
| L201 | P7 unknown account is NotFound and malformed UUID is Invalid | 不归入 · 功能 | 核对未知账号和无效 UUID 的错误映射。 |
| L212 | P8 agent bearer writes its linked account's card and leaves another account untouched | 不归入 · 功能 | 在开闸夹具里验证 Agent 只写入自己的资料。 |
| L234 | P9 directory returns all 25 handles in order on two email-free pages and omits the final cursor | 不归入 · 功能 | 核对目录排序、分页、隐去邮件及终页游标。 |
| L257 | P10 malformed after handle returns Invalid | 不归入 · 功能 | 无效游标触发 Invalid。 |

## AgentAvatarSpec

源文件 `backend/src/test/scala/ahc/services/realtime/AgentAvatarSpec.scala`。

领域推进由 `Ref` 时钟（L258–259）控制。`Page.through`、`until`、Pong 和离场查询中的五秒，以及框架的 `munitIOTimeout`，用来终止挂起。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L281 | L3 enters and is rendered as Agent, L4 sweep persists departure, L5 first teleport re-enters | 不归入 · 受控时间 | 用 Ref 时钟推进 59/60 秒并响应 Pong，核对 Agent 进入、被 sweep 持久化及传送重入。 |
| L350 | L6 loads, regenerates and persists HP on departure, re-entry and snapshot | 不归入 · 受控时间 | 用注入的时刻推进 HP 恢复，比较离开、重入与快照记录。 |
| L379 | L7 Human takeover assigns both roles, keeps the avatar online and writes HP | 不归入 · 受控时间 | 手动推进 HP 恢复时间，检查 Human 接管后的角色、位置与持久状态。 |
| L409 | L8 Monitor tabs cannot step or take over, and only Agent credentials can teleport | 不归入 · 功能等待保护 | 以已处理的闸门帧划分禁止命令与合法传送，收帧超时仅防挂起。 |
| L447 | L9 an offline Agent page welcomes a Monitor without Status until an Agent request | 不归入 · 功能等待保护 | 以 Pong 及闸门/角色帧划定观察区间，验证首次请求前没有 Status。 |
| L467 | L10 closing the last Monitor keeps the Agent for 89 seconds and sweep removes it at 90 | 不归入 · 受控时间 | 手动推进至第 89/90 秒并检查仍在线、宽限到期离开和 HP。 |
| L491 | L11 reopening during browser grace sends Welcome then Status without a Gone to the observer | 不归入 · 受控时间 | 手动推进宽限时钟，检查重开顺序及观察者没有收到 Gone。 |
| L525 | L12 restart reads persisted delegation and HP but does not resurrect an avatar without Agent activity | 不归入 · 受控时间 | 重启使用给定时刻，核对托管与 HP 从数据库恢复、活动前无 Avatar。 |
| L578 | L13 twenty concurrent teleports and Human takeover finish in five seconds with no late Agent movement | 归入 `Load` | L615 给并发工作段五秒真实完成限额（033 §5 的 L13），另验 19 个晚到请求被拒、切换后没有移动与 HP 持久化。 |
| L635 | L14 fifty gate cycles interleave HTTP requests, delegation changes and timeout sweeps | 不归入 · 功能等待保护 | L678 的 85s 防整段 50 次协调挂起；每轮手动推进 61 秒触发离线并检查闸门、头像和数据库，033 的 L14 无 85s 通过标准。 |
| L682 | L16 a Human cookie sends in an existing direct chat while Monitor and spends one avatar MP | 不归入 · 功能 | 核对 Monitor 的人类 Cookie 可发送私聊并扣一次 MP。 |
| L717 | B1 each Monitor gets one Status per movement or controller change, with no quiet duplicates | 不归入 · 功能等待保护 | 以收到三轮 Roster 为观察窗口（L712）检查安静期无重复 Status；位置与状态由可控时钟及动作改变。 |
| L775 | B2 after Human delegation restores Pilot and Occupied, only the Pilot Step gets Status | 不归入 · 功能等待保护 | 等待角色切换及 Roster 帧核对只有 Pilot 步进推 Status，无真实投递时限。 |

## EventBusSpec

源文件 `backend/src/test/scala/ahc/services/realtime/EventBusSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L26 | E1 every matching subscription and the all stream receive the event | 不归入 · 功能等待保护 | L24 的五秒保护等标记，判读个人、全量订阅的匹配与隔离。 |
| L51 | E2 300 publishes finish within the limits and a slow subscriber keeps the newest 256 | 归入 `Load` | L55–75 用真实单调时钟测量 300 次发布，最慢 <50 ms、总计 <1s；同时核对保留最新 256 条、丢弃 44 条。 |
| L86 | E3 one publisher preserves the order of 1,000 events for both streams | 不归入 · 功能等待保护 | L93 的五秒保护同时协调发布、读取；通过断言检查两条流的顺序和无丢失。 |
| L104 | Concurrent publications agree across streams and count each eviction once | 不归入 · 功能等待保护 | L112–114 的五秒限额保护并发发布与收齐队列；比较两个子序列、保留尾部和逐次淘汰计数。 |
| L125 | E4 canceling a subscriber removes its buffer before 10,000 more publications | 不归入 · 功能等待保护 | L133–137 的五秒防等待资源、额外发布或排空时挂起；035 工单 E4 要求释放后 10,000 次发布且掉落不增长。 |
| L145 | E5 noop ignores publications and its streams end without items | 不归入 · 功能等待保护 | L157 的五秒防空流出现回归时挂起，检查空结果和零丢弃。 |

## GateSpec

源文件 `backend/src/test/scala/ahc/services/realtime/GateSpec.scala`。

领域时钟由场景 `Ref` 推进。等待 `GateChanged` 和页面计数的五秒（L148、L167）用于终止挂起，G16 工作段的五秒单独判定。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L205 | G1 a blocked directory request records the authenticated Agent before checking all blockers | 不归入 · 受控时间 | 在固定时刻验证被挡请求先更新 Agent 活跃时间、再返回全部阻挡项。 |
| L217 | G2 identity/me and agent/gate are exempt and each advances seen to its request time | 不归入 · 受控时间 | 推进注入时钟，验证 me 和 agent/gate 豁免且分别写入 seen。 |
| L230 | G3 delegating on a Pilot tab and the first Agent request each notify the world page | 不归入 · 功能等待保护 | 以 GateChanged/角色帧完成条件核对托管、首次请求与闸门通知，等待函数只防挂起。 |
| L260 | G4 a background page answering Pong and an Agent polling every 30 seconds stay active for six minutes | 不归入 · 受控时间 | 手动推进 30 秒请求间隔，总计 360 秒；Pong 和五秒等待只协调帧。 |
| L276 | G5 closing the last page permits second 89 and refuses at the exact 90-second deadline | 不归入 · 受控时间 | 手动推进 Ref 时钟至第 89/90 秒，核对访问在宽限边界切换。 |
| L291 | G6 reconnecting during grace clears the deadline and stays active past the old expiry | 不归入 · 受控时间 | 手动跨越原宽限截止，验证重连清除截止且无多余离开。 |
| L311 | G7 the sweep sends one AgentOffline at 60 seconds and an Agent request reopens the gate | 不归入 · 受控时间 | 手动推进到第 60 秒，检查唯一离线通知及请求后重新开闸。 |
| L334 | G8 taking and returning Human control broadcasts each change and preserves the gate exemption | 不归入 · 功能等待保护 | 等待各次 GateChanged 通知，检查托管切换及探针豁免。 |
| L357 | G9 new world and gateway load delegation from PostgreSQL and start with no Agent seen | 不归入 · 功能 | 重建 world/gateway 后检查数据库托管及 Agent seen 未复活。 |
| L379 | G10 delegation before first entry creates the avatar with its spawn position and default MP | 不归入 · 功能 | 检查首次进入位置、控制者和初始 MP。 |
| L402 | G11 a revoked credential returns 401 and cannot defer the AgentOffline notification | 不归入 · 受控时间 | 吊销后手动跨越离线边界，检查无效凭证未延长活动。 |
| L419 | G12 all four Human-only endpoints return 403 before the gate, update seen and preserve state | 不归入 · 受控时间 | 按注入时刻核对四条 Human-only 端点拒绝、刷新 seen 且状态不写。 |
| L445 | G13 Human reads bypass the gate and do not mark the Agent online | 不归入 · 功能 | 核对人类读取绕过闸门且无 Agent 活动标记。 |
| L457 | G14 public world info ignores an optional Agent credential and does not update seen | 不归入 · 功能 | 检查公开 world info 无视可选凭证，seen 不变。 |
| L467 | G15 changing delegation requires CSRF, a valid body and a valid session | 不归入 · 功能 | 核对托管写入的 CSRF、请求体和会话要求。 |
| L481 | G16 twenty concurrent Agent reads and a Human takeover linearize within five seconds | 归入 `Load` | L487 给 20 个并发请求和 1 次接管五秒真实完成限额（032 G16），L485–503 的单调时钟区间检查线性化，另验证最终 GateChanged。 |

## GatewaySpec

源文件 `backend/src/test/scala/ahc/services/realtime/GatewaySpec.scala`。

改动涉及世界页夹具和测试 stub。套件内既有用例也逐例列出。C5/C6 的标签来自 030。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L138 | G1 first session sends Welcome(Pilot) then Status and enters the world once | 不归入 · 功能等待保护 | 有限收帧等待仅验证首次 Welcome/Status 顺序和只进世界一次。 |
| L156 | G2 second session is Occupied and both tabs receive the two-page gate | 不归入 · 功能等待保护 | 等消息帧并核对第二个标签页及世界页计数。 |
| L172 | G3 takeover notifies both tabs of their exchanged roles | 不归入 · 功能等待保护 | 等待取权变更帧，核对角色交换。 |
| L186 | G4 Occupied step is ignored before the next processed takeover | 不归入 · 功能等待保护 | L194 等下一次 TakeOver 确认为屏障，检查此前 Occupied 步进被忽略。 |
| L206 | G5 Pilot accepted and blocked steps receive Status and Correction | 不归入 · 功能等待保护 | 等待并比对步进后的 Status 及 Correction。 |
| L223 | G6 reconnecting within grace clears the deadline without leaving the world | 不归入 · 受控时间 | 手动推进宽限时钟，重连时清除截止且无离开。 |
| L248 | G7 grace expiry calls leave once and the observing client receives Gone | 不归入 · 受控时间 | 手动推进至宽限结束，验证恰一次离开和 Gone。 |
| L265 | G8 nearby players each see only the other human in their roster | 不归入 · 功能等待保护 | 等 Roster 核对两个玩家分别可见对方。 |
| L278 | G9 fifteen text frames are accepted in one second and the sixteenth closes with 1008 | 不归入 · 受控时间 | 冻结夹具时钟，核对同一秒内 15 个消息及第 16 帧关闭码。 |
| L295 | G10 server Ping keeps a Pong responder online while the silent peer times out | 不归入 · 功能等待保护 | L295–319 使用真时钟和短 Ping/超时驱动协议状态，验证无响应方下线和 Pong 方保持在线，未比较完成耗时。 |
| L322 | G11 undecodable client text closes with 1003 | 不归入 · 功能等待保护 | 等待关闭帧，核对不可解码文本的关闭码。 |
| L333 | C3 a blocked enter lets another pilot connect, acknowledge ten steps and receive periodic rosters | 不归入 · 功能等待保护 | L362–364 的四秒竞速负责在回归时解除阻塞；检查 Alice 阻塞期间 Bob 独立进展，沿用 030 分类。 |
| L369 | C4 at the exact grace deadline a reconnect waits for the in-flight leave, 50 times | 不归入 · 受控时间 | L391–409 固定在宽限截止并检查 50 轮互斥顺序；三秒只等 sweep 进入。 |
| L417 | C5/C6 fifty concurrent pilots complete twenty steps each in five seconds with snapshots, then leave | 已有 `Load` | L459 的五秒覆盖 50 个 Pilot 各 20 步和同时快照；C6 两个五秒仅保护离开及宽限清理，单个组合用例已有标签。 |

## RelaySpec

源文件 `backend/src/test/scala/ahc/services/realtime/RelaySpec.scala`。

通用 `await` 默认五秒（L62–63），用于标记及收帧保护。明确的一秒 E12 覆盖付款后交付，单独判定。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L265 | E6–E8 acquaintance, acceptance and idempotent private chat reach only both friends' world pages | 不归入 · 功能等待保护 | 同一标记截断各页面帧并核对搭话、接受、重试私聊及订阅隔离，五秒只保护收帧。 |
| L300 | E9 both Monitor pages receive the Human message and Agent-authenticated reply | 不归入 · 功能等待保护 | 按标记查看两个 Monitor 的双向消息，验证 Human 与 Agent 发送类型。 |
| L328 | E10–E11 Proposed, Forming and Settled reach members and viewers; circle chat stays with members | 不归入 · 受控时间 | 手动推进圈阶段，核对各页面的事件受众及圈聊只投成员；等待帧有通用保护。 |
| L393 | E12 acquaintance, circle creation and chat each send one current Status to every payer page within one second | 归入 `Load` | L381–383 在每次 HTTP 完成后用一秒真实限额等所有付款页收到 Status（035 E12）；同时验证费用、当前 MP 及每页只有一帧。 |
| L420 | E12 a rolled-back message insert publishes its debit only after the conversation transaction releases its lock | 不归入 · 功能等待保护 | 用 NOWAIT 探针验证发布已晚于事务解锁，观察标记前的帧和回滚状态；未走 L381 的一秒限额。 |
| L466 | E13 insufficient MP and an offline sender leave pages without Status or social changes | 不归入 · 功能等待保护 | 用事件标记核对扣费失败或离线发送没有 Status/社交推送，等待只保护读流。 |
| L495 | E14 opening Agent control enters the world and Agent timeout relays the subsequent departure | 不归入 · 受控时间 | 手动推进 Agent 超时以驱动离开事件，核对进入/离开受众。 |
| L519 | E15 GateChanged uses the dedicated page frame and still reaches the bus after the last page expires | 不归入 · 受控时间 | 手动推进最后一页宽限期限，核对专用 GateChanged 帧与关闭页面后的总线事件。 |
| L601 | E16 throwing social and chat publication ports leave command results and database state intact | 不归入 · 功能 | 注入发布异常，比较命令返回值、数据库状态和发布尝试次数。 |
| L629 | E17 concurrent responses to the same invitation publish only the committed outcome | 不归入 · 功能等待保护 | 并发应答后以标记收齐帧并核对只有已提交结果。 |
| L657 | E18 ten concurrent senders deliver all 200 increasing circle sequences to all ten open pages with zero drops | 不归入 · 功能等待保护 | L657–691 检查 10 个并发发送者的 200 个序号、逐页顺序、未关页和零丢弃；通用标记收帧（L62–63、L210）五秒仅防挂起，035 E18 无完成时限。 |

## TabSessionsSpec

源文件 `backend/src/test/scala/ahc/services/realtime/objects/TabSessionsSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L22 | T1 first connection pilots; second connection is occupied and both count as present | 不归入 · 功能 | 核对初次连接为 Pilot、次次为 Occupied、计数及重复连接。 |
| L30 | T2 takeover swaps both roles and preserves opening order | 不归入 · 功能 | 验证接管交换角色且打开顺序不变。 |
| L41 | T3 takeover by the current pilot changes nothing | 不归入 · 功能 | 当前 Pilot 接管是空操作。 |
| L47 | T4 disconnecting the pilot promotes only the earliest remaining connection | 不归入 · 功能 | 断开 Pilot 后只提升最早剩余页面。 |
| L57 | T5 grace starts on the last disconnect and expires exactly at 90 seconds | 不归入 · 受控时间 | 对固定 epoch 的第 89/90 秒直接调用 graceExpired。 |
| L67 | T6 reconnecting in the grace period clears the deadline and assigns pilot | 不归入 · 受控时间 | 从固定时刻断开再重入，核对截止清除及 Pilot 角色。 |
| L75 | G17 presence combines world delegation and agent activity with tab count and grace | 不归入 · 受控时间 | 以给定 seen 与宽限计算在场状态，核对容器和托管。 |
| L83 | T7 human control and agent offline always block; a world page or grace prevents NoWorldPage | 不归入 · 受控时间 | 以第 89/90 秒输入检查 NoWorldPage 及其他阻挡项。 |
| L91 | L2 Agent connections are monitors, including reconnects during grace | 不归入 · 受控时间 | 固定时刻构造宽限重连，核对 Agent 不同连接的 Monitor 角色。 |
| L104 | L2 roles follow delegation in opening order and notify only for changes | 不归入 · 功能 | 核对角色按打开顺序分派，通知只包含确有变更的页面。 |
| L122 | L2 assigning roles preserves an empty account's grace deadline | 不归入 · 受控时间 | 用固定时间构造空账号宽限期，断言切换角色保留截止。 |

## CircleSpec

源文件 `backend/src/test/scala/ahc/services/social/CircleSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L143 | K1 creation charges 15 MP and invites only unblocked players inside the circle | 不归入 · 功能 | 核对创建扣费金额及受邀者范围。 |
| L166 | K2 concurrent replay shares one circle and one charge; a distinct key creates another circle | 不归入 · 功能 | 并发重试共享同一圈和扣费，独立键创建另一圈。 |
| L187 | K3 expiry at exactly 60s dissolves a proposed circle, clears invitations, posts once | 不归入 · 受控时间 | 手动置时钟至 60 秒，检查解散、邀请清空与一次公告。 |
| L205 | K4 first acceptance starts forming and the next acceptance preserves the deadline | 不归入 · 受控时间 | 固定派发时刻并推进接受时刻，核对后续接受不改成圈期限。 |
| L226 | K5 at the forming deadline only three present members settle a circle | 不归入 · 受控时间 | 在构造的成圈截止执行 sweep，核对在场三人。 |
| L247 | K6 scatter grace resets after 29s of absence and dissolves only after 30 continuous seconds | 不归入 · 受控时间 | 用手动时刻验证 29 秒重置和连续 30 秒离散期限。 |
| L265 | K7 circle chat enforces membership, phase and range; members can read after dissolution | 不归入 · 受控时间 | 以受控时钟及位置构造圈两种阶段和解散，验证成员读写权限。 |
| L294 | K8 joining requires an open settled circle, presence, range, and a new member | 不归入 · 功能 | 核对开放、已成圈、在场、距离及非重复加入条件。 |
| L322 | K9 leaving revokes read and write access; the final departure dissolves immediately | 不归入 · 功能 | 核对离开后撤权及最后成员离开触发解散。 |
| L343 | K10 creator alone renames or changes openness; changes produce the specified system records | 不归入 · 功能 | 核对只有创建者可更改名称、开放性和对应系统消息。 |
| L370 | K11 idle expiration uses the last message including system activity, not the creation time | 不归入 · 受控时间 | 以手动时间推演含系统消息的空闲期限。 |
| L385 | K12 relations show current circles and invitations; inbox retains dissolved circle history | 不归入 · 功能 | 核对关系响应包含有效圈和邀请，收件箱保留已解散的历史。 |
| L405 | K13 accepting at expiration races sweep without producing a partial membership or duplicate transition | 不归入 · 受控时间 | 将时钟推进至到期边界并与 sweep 竞争，检查无部分提交或重复转换。 |
| L452 | K13 concurrent open joins wait for the circle row lock and create five distinct memberships and messages | 不归入 · 功能等待保护 | L439、L446 每 25 ms 查锁，12 秒保护等待行锁关系；断言成员、消息和阶段。 |
| L470 | K14 all seven circle routes require authentication and every write requires CSRF | 不归入 · 功能 | 检查七条路由的认证，以及写操作缺少 CSRF 时无写入。 |
| L507 | K16 nearby includes both phases inside the rectangular view, ordered by distance and circle id | 不归入 · 功能 | 检查两阶段圈的可见矩形、距离排序及 ID 次序。 |

## SocialSpec

源文件 `backend/src/test/scala/ahc/services/social/SocialSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L127 | S1 acquaintance at distance 3.9 creates a shared temporary friendship and first system message | 不归入 · 受控时间 | 按给定时刻核对临时好友、邀请的期限及第一条系统消息。 |
| L148 | S2 rejects distance 4.1, either offline actor, and self; exactly four is in range | 不归入 · 功能 | 检查距离阈值、离线与本人限制。 |
| L168 | S3 same key replays invitation; different key conflicts until the invitation expires | 不归入 · 受控时间 | 手动跨过期限，检查幂等重试和其他键的结果。 |
| L186 | S4 expired invitation cannot be accepted; declining a fresh invitation closes it | 不归入 · 受控时间 | 用给定过去时刻造已过期邀请，核对拒绝和新邀请的关闭。 |
| L201 | S5 player message renews from sentAt; system message does not renew temporary friendship | 不归入 · 受控时间 | 以输入时间戳核对只由玩家消息续期。 |
| L218 | S6 expired temporary friends retain read access, lose write access and reuse history on renewal | 不归入 · 受控时间 | 手动推进到期后，核对读写权限与恢复时复用历史。 |
| L240 | S7 promotion requires a temporary friend, mutual confirmation, and posts a permanent system message | 不归入 · 功能 | 核对晋升的关系前置条件、互相同意及系统记录。 |
| L259 | S7 either participant at the permanent friend limit precludes a promotion invitation | 不归入 · 功能 | 核对任意参与人已达永久好友数量上限时拒绝。 |
| L280 | S8 removal revokes both participants' read and write access and retains stored history | 不归入 · 功能 | 移除双向访问后，数据库仍保有历史。 |
| L299 | S9 blocking removes friendship and pending invitations; unblocking enables a fresh acquaintance | 不归入 · 功能 | 核对屏蔽移除关系与邀请、解除后可重新搭话。 |
| L326 | S10 inbox orders direct chats by latest message, including own messages in unread counts | 不归入 · 功能 | 核对基于消息先后顺序的收件箱及未读计数。 |
| L342 | S11 third party cannot read or discover a direct chat; circle and group access is closed | 不归入 · 功能 | 核对第三方读取和发现私聊的权限限制。 |
| L365 | S12 simultaneous opposite invitations and accepts produce one friendship, one room and no orphan | 不归入 · 功能 | 并发反向请求后核对唯一好友关系、会话及无孤儿。 |
| L391 | S13 social and inbox endpoints require authentication and every social write requires CSRF | 不归入 · 功能 | 检查认证和所有社交写操作的 CSRF。 |
| L429 | M1 only successful new acquaintance charges eight MP; insufficient MP creates no invitation | 不归入 · 功能 | 核对成功搭话才扣 8 MP，以及 MP 不足时无邀请。 |

## MoveToSpec

源文件 `backend/src/test/scala/ahc/services/world/MoveToSpec.scala`。

时刻由 `Ref` 手动更新并调用 `advance`。票据 ETA、移动 tick、到达、过期和遭遇计算基于领域时钟。M19 并发批次的五秒为真实时限。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L282 | M4 accepts Agent move-to through HTTP with the exact ticket and no immediate movement | 不归入 · 受控时间 | 用固定起时计算票据到达时间，HTTP 发单后位置未立即变更。 |
| L295 | M5 validates view, terrain, reachability and presence without disturbing a previous route | 不归入 · 功能 | 核对视野、地形、可达和在场校验及原路径保留。 |
| L330 | M6 rejects Human callers in either mode and an authenticated Agent after Human takeover | 不归入 · 功能 | 核对 Human 不可调用、接管后已认证 Agent 被暂停。 |
| L353 | M7 ten 100 ms ticks move 2.5 tiles, settle MP before charging, and retain the remaining waypoints | 不归入 · 受控时间 | L353–377 按 Ref 注入十个 100 ms tick，核对移动、MP 结算和剩余路径。 |
| L379 | M8 arrives exactly at the target center and later advance only allows MP recovery | 不归入 · 受控时间 | 逐步注入时刻至目标点及离开后续 tick，核对位置不变且 MP 回升。 |
| L395 | M9 caps a two-second clock jump at half a second of walking | 不归入 · 受控时间 | 直接注入两秒跳变，检查移动只结算半秒。 |
| L409 | M10 walks at full speed for one second with zero MP throughout | 不归入 · 受控时间 | 注入一秒领域时间，验证 MP 为零时仍按全速行走。 |
| L426 | M11 follows a bent route from the exact position and stays on walkable terrain | 不归入 · 受控时间 | L442–443 ETA 与预测路程在 ±1 ms 内，输入由固定起时与人造 tick 给定，检查弯路和地形。 |
| L458 | M12.1 a new order replaces the old route from the current fractional position | 不归入 · 受控时间 | L477 ETA 与新路线预测在 ±1 ms 内；用可控起时和当前位置断言旧路线替换。 |
| L485 | M12.1 a zero-step order clears an active route without recentering | 不归入 · 受控时间 | 用 tick 造出原路径的分数位置，检查零步订单清空路线而不吸附。 |
| L501 | M12.2 Agent teleport stops the path at the teleport target | 不归入 · 受控时间 | 以 tick 造出在途状态，检查传送清除路径并停在目标。 |
| L518 | M12.3 taking Human control discards the route through a subsequent Agent redelegation | 不归入 · 受控时间 | 在手动推进路径时接管并重新托管，核对路径在接管后清除。 |
| L538 | M12.4 gateway timeout persists the current tile, and Agent reentry has no path | 不归入 · 受控时间 | 直接设过期时刻并等 sweep，核对数据库停点与重入后无路径。 |
| L562 | M13 emits sightings on entry and reentry, including the final tick, and ignores others after arrival | 不归入 · 受控时间 | 在手动 tick 的进入、重入、终止点检查遭遇及到达后的不触发。 |
| L596 | M14 assigns same-tick encounters by ascending account ID for both controllers | 不归入 · 受控时间 | 固定同一 tick，核对相同时间的遭遇由账号 ID 升序分配。 |
| L615 | M15 acknowledgement is inclusive and idempotent, and a high acknowledgement empties the buffer | 不归入 · 功能 | 核对包含式 ack、幂等以及更高 ack 清空列表。 |
| L633 | M16 encounters survive offline delegation changes and continue the sequence after reentry | 不归入 · 受控时间 | 手动推进离线/重入后核对缓冲保留及序号延续。 |
| L669 | M17 keeps only encounter sequence numbers 6 through 205 after 205 entries | 不归入 · 受控时间 | 用 tick 注入 205 次进入，核对缓冲只留最后 200 个序号。 |
| L684 | M18 snapshotAll and leave persist their respective intermediate tiles and vitals | 不归入 · 受控时间 | 用不同人工时刻造出快照/离开位置和数值并比对数据库。 |
| L712 | M19 twenty concurrent orders, snapshot, advance and delegation changes finish within five seconds | 归入 `Load` | L736 给 20 个 move-to、快照、advance 及切换五秒真实完成限额（034 M19）；另验有效路径、位置和唯一在线记录。 |
| L764 | M20 twenty real gateway timeouts and reopenings clear paths and preserve the encounter sequence | 不归入 · 受控时间 | L275–278 设定注入时钟的 Agent 截止，20 次真实网关 sweep/重入核对路径清除和遭遇序号。 |
| L804 | M21 observer receives real Roster frames with smooth Agent walking at 0.25 tiles per tick | 不归入 · 功能等待保护 | L812 五秒仅保护等 Roster 位置帧；验证人工 tick 每次 0.25 格。 |
| L837 | M22 advance leaves pathless Human and Agent avatars alone and preserves keyboard allowance | 不归入 · 受控时间 | 给定 advance 时刻，核对无路径头像及键盘移动额度保持。 |
| L862 | M23 exported world.move-to declares the schemas, errors and Agent operating constraints | 不归入 · 功能 | 核对导出工具的 schema、错误项及 Agent 操作约束。 |

## WorldSpec

源文件 `backend/src/test/scala/ahc/services/world/WorldSpec.scala`。

D-023 预热变动在既有负载用例 C5 内。W12 只有 HTTP 夹具接线变化，套件中其余用例亦逐一核对。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L98 | W1 info returns the real auditorium and default game rules | 不归入 · 功能 | 核对真实地图元数据及默认游戏规则。 |
| L106 | W2 first enter creates one full-health human at the spawn center | 不归入 · 功能 | 核对初次进入造出满血头像及默认位置。 |
| L118 | W3 repeated enter preserves in-memory movement and a single avatar row | 不归入 · 功能 | 重复进入保留内存位置和唯一数据库行。 |
| L130 | W4 two-tile walk charges one MP; a later walk settles elapsed regeneration first | 不归入 · 受控时间 | 推进注入时钟后检查先结算回蓝再扣费。 |
| L143 | W5 a short step into the auditorium is corrected without a charge | 不归入 · 功能 | 核对撞入礼堂的修正位置和不扣费。 |
| L158 | W6 step and teleport outside the world report notInWorld | 不归入 · 功能 | 核对离线时 step 和 teleport 的错误。 |
| L168 | W7 teleport charges the distance cost and immediately restores three tiles of allowance | 不归入 · 功能 | 验证传送距离扣费及恢复三格移动额度。 |
| L183 | W8 building and out-of-bounds teleports preserve the original state | 不归入 · 功能 | 检查建筑与越界传送不改变状态。 |
| L200 | W9 repeated teleports cannot overspend; rejected cost and current MP are exact | 不归入 · 功能 | 多次传送后核对余额和拒绝金额。 |
| L216 | W10 leave persists a fractional position as a tile; reconnect settles ten offline seconds | 不归入 · 受控时间 | 手动推进离线十秒，核对落格、重连与 MP 结算。 |
| L234 | W10 reconnect falls back to spawn when the stored tile has become a building | 不归入 · 功能 | 验证所存位置变成建筑后的出生点回退。 |
| L244 | W11 snapshotAll persists both players' settled MP, positions and timestamp | 不归入 · 受控时间 | 核对按注入时刻快照的两名玩家位置、MP 和数据库时间戳。 |
| L268 | W12 real teleport HTTP route distinguishes 401, 403, 409 and malformed-body 400 | 不归入 · 功能 | 检查真实 HTTP 认证、闸门、业务和请求体状态码。 |
| L306 | W13 twenty concurrent steps share one allowance and one final position | 不归入 · 功能 | 20 个并发步进共享额度并验证最终位置。 |
| L333 | avatars lists online human players at their current positions and removes departed players | 不归入 · 功能 | 核对在线头像列表的最新位置及离开移除。 |
| L400 | C1 a blocked leave writes once; B takes ten steps in 500ms during both leave and snapshot writes | 已有 `Load` | L410 要求 A 的写入被阻塞时 B 两批各 10 步分别在 500 ms 内完成；L382–383 的四秒只协调锁与写任务。 |
| L430 | C2 one account's concurrent enter, twenty steps, teleport and leave have a legal serial result | 不归入 · 功能等待保护 | L442 五秒保护并发协调，判定移入、步进、传送、离开的合法串行结果。 |
| L474 | C5 fifty real accounts enter and take 1000 accepted steps while PostgreSQL snapshots run in five seconds | 已有 `Load` | L508 的 30 秒保护 D-023 预热；L510 按原五秒通过限额使 50 个账号进入走满 1,000 步且并行 PostgreSQL 快照。 |
| L531 | 026 W1 spend debits the online balance and settles regeneration before a later charge | 不归入 · 受控时间 | 注入后续时刻，检查再扣费前先结算 MP。 |
| L547 | 026 W2 spend preserves insufficient MP and rejects an account outside the world | 不归入 · 功能 | 验证余额不足和不在世界的扣费拒绝。 |
| L562 | 026 W3 ten concurrent fifteen-MP charges against one full balance admit exactly six | 不归入 · 功能 | 核对十个并发扣费中恰有六次可由余额支持。 |

## AgentStateSpec

源文件 `backend/src/test/scala/ahc/services/world/objects/AgentStateSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L12 | L1 restores ten HP in 100 seconds at six per minute | 不归入 · 受控时间 | 输入时刻相差 100 秒，纯计算验证每分钟 6 HP 的恢复率。 |
| L17 | L1 caps HP and updates the timestamp at and above the cap | 不归入 · 受控时间 | 给定时刻验证达到/超过上限及时间戳更新。 |
| L25 | L1 retains partial progress until enough time has passed for one HP | 不归入 · 受控时间 | 给定多个时刻，验证分段进度保留和下一点 HP。 |
| L33 | L1 a clock rollback below the cap leaves HP and its timestamp intact | 不归入 · 受控时间 | 输入比原时间早 100 秒，核对 HP 和时戳不变。 |
| L38 | L1 a disabled recovery rate leaves HP and its timestamp intact below the cap | 不归入 · 受控时间 | 给定恢复率为禁用及将来时刻，核对 HP 和时戳不变。 |
| L44 | L1 consumed time is truncated to whole milliseconds | 不归入 · 受控时间 | 给定恢复率与时间戳，核对消耗时长向毫秒取整。 |

## PathFinderSpec

源文件 `backend/src/test/scala/ahc/services/world/objects/PathFinderSpec.scala`。

| 声明 | 用例原名 | 判定 | 依据 |
| --- | --- | --- | --- |
| L21 | M1 returns five straight steps on open ground | 不归入 · 功能 | 核对空地直走的五步路径。 |
| L27 | M1 takes the minimum-cost detour around a wall | 不归入 · 功能 | 核对绕墙路径为成本最小。 |
| L33 | M1 returns no path to a surrounded walkable target | 不归入 · 功能 | 被障碍完全围住的可通行目标返回无路径。 |
| L38 | M1 returns an empty path when the start equals the goal | 不归入 · 功能 | 起终点相同返回空路径。 |
| L43 | M1 rejects a diagonal between two obstacles and detours around either obstacle | 不归入 · 功能 | 不允许穿过障碍的夹角并检查绕行。 |
| L53 | M1 selects the same wall detour for 100 identical searches | 不归入 · 功能 | 100 次相同输入返回同一条路径，未比较搜索耗时。 |
| L58 | M2 accepts 48 straight steps and rejects 49 | 不归入 · 功能 | 核对直走路径 48/49 步上限。 |
| L66 | M2 accepts 48 diagonal steps and rejects 49 | 不归入 · 功能 | 核对对角线路径 48/49 步上限。 |
| L74 | M2 takes a higher-cost route when the cheaper path uses too many steps | 不归入 · 功能 | 低成本路径超步数时核对可行的高成本路径。 |
| L93 | M3 includes horizontal and vertical view boundaries and excludes points beyond them | 不归入 · 功能 | 核对视野矩形横纵边界与界外点。 |
