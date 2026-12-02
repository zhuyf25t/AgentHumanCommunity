# 065 r2 · 新候选前端审核

受测产品为 `1a412a3aae6dcdac850bcf0cac2d78a143601501`。先前已审核 `22b3015..32712c3 -- frontend/src` 的全部 27 个文件。本次再审核 `git diff 32712c3..1a412a3 -- frontend/src` 的 9 个文件。两次审查合起来覆盖从项目指定基线到新候选的前端变更。[基线起的完整审查](r1-a3-source.md)

| 位置 | 新候选行为与复核要点 |
|---|---|
| BigMapOverlay | 缩放前记录鼠标在实际地形 surface 上的比例；缩放后按新 surface 尺寸和居中留白恢复滚动位置。滚轮、按钮、坐标定位和「回到我」共用几何变换。地形小于视口时，该轴不能滚动；输出区分强制边界、像素取整与可保持原格时的偏移。粗指针设备另有手势提示。 |
| SideColumns | FriendItem、CircleItem、ChannelColumn 的永久群按钮复用 openThread，同时选择对应会话并切换到 list。世界紧凑线程与主页分栏使用同一个会话 ID；分别在真实好友、圈和永久群上检验。 |
| WorldPage、HubLayout、InviteFriend | 手机通知层从 top-12 改至 196 px，移动导航改为换行，邀请面板改用新的固定位置。在 390×844 实测实际 HUD 与通知的边界、各导航元素是否可命中、世界与聊天能否切换。196 px 是固定位置，动态字体或更高 HUD 仍建议单独验证。 |
| CardPage、DirectoryPage、PlayerPopover | 保存成功后按返回 accountId 写入共享名片缓存，使用服务端已确认的完整名片；目录卡、气泡与预览启用长文本断行，并限制网格最小宽度。使用原 T2 驱动实测缓存值和 135 个连续英文字符的实际宽度。 |
| useMediaQuery | SSR fallback 从 true 改为 false。当前入口是 createRoot，匿名和登录用户的客户端初始分支按 matchMedia 返回值选择；若将来有 SSR，桌面宽屏可能在水合后切换布局。监听函数仍随渲染重新创建。 |
| ChatDock、WorldCanvas | 两个文件相对上一候选没有修改。联系人操作的可见行为由 SideColumns 和 ChatDock 共同决定，单独静态比较不足以通过回归。手机渲染与 tileAt 继续共用 scale、dpr 与相机原点，用真实点地面、点人的结果验证。 |

## 原名片复现点

在驱动 `9e0027d3bea9199b58e5c0ef8c72db6294e967b9` 的独立检出中执行 `node scripts/qa/065-review.cjs http://127.0.0.1:18765 <output-directory>/r2-a3-browser.json`，退出 0。运行前后 `git --no-optional-locks status --porcelain` 均为空。服务端为从新 M 构建的 JAR，SHA-256 `c4353435164006af52850ca9baf0caa48bcac90e214dfde7590a9a66257269ff`。无头 Chromium 159.0.8154.6。

| 用户操作 | 首个候选 | 新候选 |
|---|---|---|
| 保存「新名片观察员」，观察侧栏，再站内前往用户列表 | 预览和服务端为新名；侧栏保留原名，刷新后才变 | 预览、服务端和侧栏同为新名；站内跳转后仍为新名 |
| 手机 390×844，公开简介包含 135 个连续字母 a | 内容区 clientWidth/scrollWidth = 390/1097；卡片 356/1080 | 内容区 390/390；卡片 356/356；简介本身 324/324 |

四个匿名路由继续显示登录入口，账号专用导航和配对操作均未渲染。[原始观测](r2-a3-browser.json) · [上轮对照](r1-a3-browser.json)
