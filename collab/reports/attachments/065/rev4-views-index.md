# 065 r4 三档界面复验

| 状态 | 1440×900 | 1366×768 | 390×844 |
| --- | --- | --- | --- |
| 世界 · 聊天收起 | [PNG](rev4-views-1440x900-world-collapsed.png) | [PNG](rev4-views-1366x768-world-collapsed.png) | [PNG](rev4-views-390x844-world-collapsed.png) |
| 世界 · 聊天展开 | [PNG](rev4-views-1440x900-world-expanded.png) | [PNG](rev4-views-1366x768-world-expanded.png) | [PNG](rev4-views-390x844-world-expanded.png) |
| 大地图 · 1× | [PNG](rev4-views-1440x900-big-map-1x.png) | [PNG](rev4-views-1366x768-big-map-1x.png) | [PNG](rev4-views-390x844-big-map-1x.png) |
| 大地图 · 放大后拖动 | [PNG](rev4-views-1440x900-big-map-zoom-pan.png) | [PNG](rev4-views-1366x768-big-map-zoom-pan.png) | [PNG](rev4-views-390x844-big-map-zoom-pan.png) |
| 名片气泡 | [PNG](rev4-views-1440x900-player-card.png) | [PNG](rev4-views-1366x768-player-card.png) | [PNG](rev4-views-390x844-player-card.png) |
| 通讯录 | [PNG](rev4-views-1440x900-contacts.png) | [PNG](rev4-views-1366x768-contacts.png) | [PNG](rev4-views-390x844-contacts.png) |
| 请求 | [PNG](rev4-views-1440x900-requests.png) | [PNG](rev4-views-1366x768-requests.png) | [PNG](rev4-views-390x844-requests.png) |
| 画圈对话框 | [PNG](rev4-views-1440x900-circle-dialog.png) | [PNG](rev4-views-1366x768-circle-dialog.png) | [PNG](rev4-views-390x844-circle-dialog.png) |
| 主页 · 私聊 | [PNG](rev4-views-1440x900-home-direct.png) | [PNG](rev4-views-1366x768-home-direct.png) | [PNG](rev4-views-390x844-home-direct.png) |
| 我的名片 | [PNG](rev4-views-1440x900-me-card.png) | [PNG](rev4-views-1366x768-me-card.png) | [PNG](rev4-views-390x844-me-card.png) |
| 我的 Agent | [PNG](rev4-views-1440x900-me-agent.png) | [PNG](rev4-views-1366x768-me-agent.png) | [PNG](rev4-views-390x844-me-agent.png) |
| 用户列表 | [PNG](rev4-views-1440x900-people.png) | [PNG](rev4-views-1366x768-people.png) | [PNG](rev4-views-390x844-people.png) |

手机使用 Chromium 触控模拟。打开地图先验证 3×，再实际按「缩小」五次回到 1×，保存原矩阵全图。

按住 A、仍显示动作栏、HUD 与历史私聊的现场见 [移动截图](rev4-views-1440x900-motion.png)。

读取 [1440×900](rev4-views-1440x900-layout.json)、[1366×768](rev4-views-1366x768-layout.json)、[390×844](rev4-views-390x844-layout.json) 的 DOM 与事件。

[运行回执](rev4-views-runtime.json) · [驱动与产品哈希](rev4-views-driver.json) · [附件哈希](rev4-views-files.json) · [驱动源码及差异](rev4-views-driver-sources.zip)
