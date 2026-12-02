# 065 v1.1 Relay 与移动诊断

候选产品为 `88fa3031577c73002a1cbe15104307bbab615936`。六个验收入口全部通过，Playwright 退出码均为 `0`，跳过 0 项。生产诊断使用候选 LAN JAR 内的前端产物。每场使用独立空库。诊断中的有头浏览器运行在私有 Windows 桌面，系统输入桌面保持 `Default`。[逐项结果](v11-legacy-results.json) · [环境与端口](v11-legacy-host-provenance.zip) · [两版验收驱动与启动脚本](v11-legacy-driver-sources.zip)

| 入口 | 验收结果 | 证据 |
|---|---|---|
| Relay | 六阶段通过。验证双方互见、折叠聊天时的未读、画圈和 MP 校准、断线恢复，以及真实移出和重入视野后由 nearby 请求补回同一个圈。 | [执行记录](v11-legacy-m4-relay.zip) |
| 开发 A1/A2 | 360 秒、37/37 样本处于原生隐藏状态，浏览器页与 CDP 各观察到 0 条 `Walk`。 | [原始记录](v11-legacy-diag-dev-replay.zip) |
| 生产 A1/A2 | 360 秒、37/37 样本处于原生隐藏状态，浏览器页与 CDP 各观察到 0 条 `Walk`。 | [原始记录](v11-legacy-diag-prod-replay.zip) |
| 开发 A3 | 90 秒、8/8 样本处于原生隐藏状态。CSS 和 React 收到热更新，HTML 收到整页重载。两路均为 0 条 `Walk`。 | [原始记录](v11-legacy-diag-dev-hot.zip) |
| 开发正控 | 基线、React 热更新后及 HTML 整页重载后共 12 次实测。每次均通过页面和 CDP 证实同一次方向性实际位移，随后各触发一次按键释放、输入焦点、失焦或隐藏。停止后尾部及持续 `Walk` 均为 0。 | [原始记录](v11-legacy-diag-dev-control.zip) |
| 生产正控 | 基线和生产版显式整页重载后共 8 次实测，均由两路证实实际位移并通过相同的四类停止检查。停止后尾部及持续 `Walk` 均为 0。 | [原始记录](v11-legacy-diag-prod-control.zip) |

Relay 首轮并发进场时，B 的真实初始格为 `(61,35)`，A 的为 `(61,34)`。初始 Status、双向 Roster 与角色渲染均通过，前五阶段通过。⑥ 的原路径从 B 向北出发，下一格被静止的 A 占用，16 秒内没有服务端确认达到目标行，因此首轮没有执行离开或重入视野与 nearby 校验，退出 `1`。复跑让 A、B 依次走正常进场，真实初始格分别为 `(61,35)` 与 `(61,34)`。B 按原路径 W/D/A 向东走出 15 格并返回，同时核对了同一个圈。进入视野到圈重现用时 198.4 ms，nearby 响应到圈重现用时 90.64 ms。原来的时限全部通过。[首轮失败与占位说明](v11-legacy-m4-relay-attempt01.zip)

两个 360 秒历史窗使用驱动 `703933d3f77ba079bf8a687bfae979d81d745e82`。Relay 复跑、A3 和两个正控使用 `38a030bd4472a0b945ba628bd28cbea5b11a2041`。后续驱动改进了重载后的双路位移关联，两个早先历史窗均没有 `Walk` 帧。两批测试结束后 PostgreSQL 退出 `0`，所有私有端口已确认释放。[驱动和运行溯源](v11-legacy-host-provenance.zip)
