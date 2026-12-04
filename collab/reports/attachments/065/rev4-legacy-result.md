# 065 r4 三套历史验收

候选和原版测试均来自干净检出的 `7d356927863a03298bfd72d4e62c5532009f5483`。三套有效结果各通过 1 项，Playwright 均退出 `0`，0 跳过。后端用官方 LAN JAR，SHA-256 为 `3d7bd06bcffaba097f9ff82f0a541b62e58880e7a60a2a548d99b2e73b7cdc65`。每套各用一个新 PostgreSQL 16.13 空库和真实无头 Chromium。M3 与 Relay 走候选 Vite 开发入口，委托走 JAR 内编译前端。全部专用端口均已释放。[逐项退出与文件散列](rev4-legacy-results.json) · [环境、启动、关停](rev4-legacy-host-provenance.zip) · [原测试与验收脚本](rev4-legacy-driver-sources.zip)

## M3 三账号

首轮在 M3-2 退出 `1`。HTTP 成功后 1000 ms 的原断言要求 HUD MP 下降至少 14，最后采到 `100→90`；服务端相邻 Status 为 86.72 MP。独占复跑在 HTTP 200 后 20 ms 读到 `100→86`，旁路同时记录对应真实 Status 为 86.06 MP。复跑继续完成三人入圈、90 秒凝固、圈聊和私聊、两种会话的创世和 `seq=1` 消息链验证、出圈再入圈以及收尾，九阶段均通过。[两次执行及旁路时序](rev4-legacy-m3-acceptance.zip) · [截图一](rev4-legacy-m3-acceptance-screens-01.zip) · [截图二](rev4-legacy-m3-acceptance-screens-02.zip) · [早期同项通过记录](r2-a2-legacy-m3-acceptance.zip)

## M4 Relay

首轮在折叠聊天总未读已从 1 正确变为 2 后，好友徽标断言仍按安静窗前基线要求 `✉1`，打开通讯录显示 `✉2`，退出 `1`。独占复跑记录到 B 于 UTC 20:22:38.317 收到成为临时好友的系统 `Posted seq=1`，291 ms 后原测试在好友行读取 `✉1`。30 秒窗口后总未读基线仍为 1，新私信 `seq=2` 在 14.83 ms 内更新总未读为 2。六个阶段全部通过，实际重连恢复消息耗时 116.07 ms，入视野到圈重新可见为 60.72 ms，nearby 响应到圈重新可见为 10.01 ms。首轮没有记录系统消息在 B 的到达时刻，无法对其到达与好友栏更新时间作因果归因。[首轮离线复核](rev4-legacy-relay-first-analysis.md) · [两次执行及旁路时序](rev4-legacy-m4-relay.zip) · [截图](rev4-legacy-m4-relay-screens-01.zip)

## M4 委托

七个阶段全部通过。真实人类浏览器与独立无 Cookie 的 Agent HTTP 客户端完成配对、闸门打开和实际行走。客户端保持静默 66.662 秒，60.506 秒时出现 AgentOffline，期间没有新增移动、接管或瞬移。切回人类恢复 Pilot，原 Agent 凭证访问身份返回 200，访问目录返回 423 且闸门原因是 `HumanControl`。[执行记录](rev4-legacy-m4-delegation.zip) · [截图](rev4-legacy-m4-delegation-screens-01.zip)

独占补跑有两次环境中断。第一个端口 55627 重新绑定时 Windows 拒绝，未启动 Playwright。换用 55427 后，旁路采集的回调同名导致两例在创建首个浏览器页前中止。更正采集回调后才取得上述有效复跑，测试源码及原断言和时限均保持不变。两类中断均留档并从有效验收计数排除。[环境证据](rev4-legacy-host-provenance.zip) · [所有尝试](rev4-legacy-results.json)
