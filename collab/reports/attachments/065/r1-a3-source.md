# 065 r1 · A3 前端代码审核

审查区间为 `git diff 22b3015..32712c3 -- frontend/src`，共 27 个文件，新增 1,121 行、删除 680 行。下文的行号对应候选 M。实测结果、复现与严重程度见回执 §3、§6。

| 范围 | 检查及判断 |
|---|---|
| 大地图及状态 | `BigMapOverlay.tsx` 的 `zoomAround` 用整个可滚动容器的宽高保存指针比例，地形则居中绘在更小的 surface 内。有留白时两者原点和比例均不同。缩放前后直接量鼠标下的地形格，同时比较可滚动范围，才能区分算法偏差和滚动到边界。定位与「回到我」也按容器比例计算。正常鼠标拖动用 4 CSS px 阈值以及延迟清除的 moved 标志来压住随后的 click。监听 window 的 pointermove/up，缺少 pointercancel 和 pointerId 区分。A5 将鼠标、触摸分别记录。穿越调用原端点，按服务端返回的角色和格子更新自己。|
| 聊天窗口和主页 | `ChatDock.tsx` 复用同一份列表和线程。世界宽屏打开后让出 360 px，手机覆盖整屏。主页在 md 以上保留 340 px 会话列表，窄屏通过返回键切换。请求、通讯录两个分支先于线程判定。`SideColumns.tsx` 的好友、圈、永久群入口只设置 chat.open，通讯录分区仍可保持选中，用户需要再切到消息。新群入口也应直接验证。消息的来源标识和颜色仍取自 authorLabel；预览补取最后一个发言人的名片。系统消息、永久群邀请、圈内发言条件分别保留。|
| 匿名和统一导航 | `HubLayout.tsx` 对账号空值隐藏消息、通讯录、请求、Agent、名片、用户列表和邀请入口。三个内容页有各自的登录提示，匿名 /home 单独显示登录页。导航把会话、请求数量取自社交 store；冷启动的非主页若未加载这些数据，角标可能缺失。读取名片的缓存位于 usePlayerNames，保存名片的响应由 CardEditor 自己处理，应核对保存后侧栏与列表显示是否一致。|
| 媒体查询与 SSR 初值 | `useMediaQuery.ts` 提供服务器快照 true，读取客户端快照时使用 matchMedia，订阅 change 并在卸载时解绑。生产入口 `main.tsx` 使用 createRoot，当前为纯客户端渲染，首次快照取真实宽度。若今后启用 SSR，窄屏将先按宽屏布局水合再更新。subscribe 函数在组件每次渲染时重新创建，频繁世界状态更新可能导致重复订阅。这两项均为静态风险。|
| 竖屏世界和点击坐标 | `WorldCanvas.ts` 在画布高大于宽的 1.1 倍时使用约 13 格的横向视野。绘制与 tileAt 使用同一份 scale、dpr 和原点，输入坐标先减 canvas 的 CSS 边界再换算设备像素。A4 在手机尺寸点真实邻接目标，核对实际响应。改变尺寸与下一次 RAF 之间，原点可能仍对应上一帧，这是短暂窗口的静态风险。|
| 世界 HUD、动作、请求与圈 | 审阅 PlayerCardHud、ActionBar、AcquaintPicker、CircleDrawDialog、MinimapCorner、OccupiedNotice、RequestsView、WorldViewport 和 WorldPage 的联动。画圈使用原生 showModal，提交仍经 createCircle；新界面在窄屏隐藏右上角小地图和普通连接状态，动作栏「穿越」在 Monitor 模式禁用。手机没有硬件 M 键时，托管中的玩家可能失去查看地图的入口。新 HUD、请求提示和聊天抽屉共享画布覆盖层，点击遮挡应以 A4 实测为准。|
| Hub 内容页、邀请与美术 | 审阅 HomePage、AgentPage、CardPage、DirectoryPage、InviteFriend 及删除的 card.css、spriteColors.ts、directory.css。名片保存仍用原 schema，公开列表仍用原游标。超长连续字符串需以手机有效内容宽度检查，页面根节点本身不水平滚动不能证明内容未被裁切。PixelIcon 的 svg 为 aria-hidden，操作名称取自按钮文本或 aria-label。移除 styles.css 的过渡规则后，在 M 的 frontend/src 中检索旧 border-ink 和 bg-ink/ 均无命中。|
| 开发模式与正式版 | `DevWorld.tsx` 改用同一大地图与媒体查询；开发路由由 import.meta.env.DEV 控制。模拟数据无法覆盖登录状态、真实成员关系、服务端 MP、画布点击后的请求和私网 HTTP 权限。A4–A6 的结论绑定真实服务器。|

## 真实浏览器复核

驱动 T2 为 `9e0027d3bea9199b58e5c0ef8c72db6294e967b9`。在独立检出内运行下列命令，输出文件指定在检出外，运行前后 porcelain 均为空。Chromium 159.0.8154.6 使用独立无头上下文。18765 运行从产品 M 构建的候选 JAR（SHA-256 `5cfac2365cdc0bd8028e2dbdae7002e9f840fbb75b67b2d66689bfde481d847e`）。

```text
git --no-optional-locks rev-parse HEAD
9e0027d3bea9199b58e5c0ef8c72db6294e967b9
git --no-optional-locks status --porcelain
node scripts/qa/065-review.cjs http://127.0.0.1:18765 <output-directory>/r1-a3-browser.json
exit 0
git --no-optional-locks status --porcelain
```

脚本记录用户实际看到的值。保存后服务端和预览都返回新显示名，侧栏仍为旧名；经站内导航去用户列表仍保留旧名，完整刷新后更新。390 px 视口下，一条合法、连续的 135 字符 ASCII 简介让用户列表内容区 scrollWidth 达到 1097 px。四个匿名路由均显示登录入口，隐藏私有导航与配对操作。[原始读数](r1-a3-browser.json)
