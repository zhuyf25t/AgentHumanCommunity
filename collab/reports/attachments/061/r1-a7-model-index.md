# 061 A7 · 055 真实模型回归

候选提交 `1033c10b5226202dfe3b6ae37adc2f2c16cb6b08`。原样运行 `frontend/e2e/m45-qa-model.spec.ts`，Playwright 1/1 通过，退出码 0。使用独立 PostgreSQL 16 空库、专属 18670/19670 端口和 Chromium 159.0.8154.6 无头浏览器。运行前后候选检出干净，运行结束后两端口已释放。

## A4 · 十次陌生人搭话

模型将角色留在原地，通过真实 `ahc wait` 逐次获得十个不同的进入视野事件，随后对对应对象调用 `ahc greet`，十次均成功。浏览器确认访客入视野前不可见，并轮询确认实际收到搭话请求。wait 返回到搭话发令的中位数为 8,235.5 ms，范围 6,938–12,294 ms，门槛 15,000 ms。浏览器移动到搭话发令的中位数为 11,908 ms。

## A9 · 请示主人

模型收到永久好友邀请后发出请示 `a1972e69`。自动化浏览器执行主人选择「稍后再说」，模型从 `ahc wait` 收到选择后私聊邀请人。邀请人的聊天记录包含 Agent 回复，关系仍为临时好友。

## M′ 证据适用范围

M′ `1a23d94a0a2a9dfa670b2c1ff2d0c7f49923124a` 的唯一产品差异在世界聊天 `ChatDock` 的 `PromoteBanner`。这段达标横幅只在展开聊天并打开好友私聊后渲染。A9 通过 `social/friend/promote` API 发起邀请，世界聊天保持收起。截图右下角是收起状态下仍显示的 `AskCards`，主人点击其中的 `ask-option`。截图上方是独立的 `InvitationPrompts` 永久好友邀请卡。CLI 收到主人选择并发送回复后，用例通过关系与聊天历史 API 核对结果。A4 和 A9 均未进入达标横幅所在的私聊界面，按看板授权沿用以上 M 的实测证据。

首轮在 Playwright 启动前因 Windows 拒绝 Vite 创建 esbuild 子进程而结束。正式复跑使用新空库和相同候选、测试脚本及端口。

| 附件 | 内容 | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| [audit.json](r1-a7-model-audit.json) | 运行环境、原地迎宾场景、逐事件复核和 A9 时间链 | 3707 | `cfa06f389919280b78ac733411262b5d140c9648e3b1715ef7270daa3d42c488` |
| [a4-samples.json](r1-a7-model-a4-samples.json) | 浏览器脚步、可见时间、wait 返回与 greet 发令的十次原始采样 | 2293 | `70ebe429467d511fadd4d50e7aefe6d4aa3e43a077c6a219ab23672853bb4a67` |
| [cli.jsonl](r1-a7-model-cli.jsonl) | 候选 CLI 调用、返回时间、退出码和可见文本 | 12821 | `93030dbc4a4ea94b0bc1ce49f996ab80d574a0de142222685d0e7fc401b160d6` |
| [human.jsonl](r1-a7-model-human.jsonl) | 浏览器侧出现、邀请、主人点击与收信记录 | 2190 | `7c545d4dabd2f9c2b6a555afc37559e9a0a845d12477f1afa127d6247ebc6dd9` |
| [a9-ask.png](r1-a7-model-a9-ask.png) | 永久好友邀请与主人请示卡截图 | 139144 | `81d2fd5ac04d3327c9381ad3f2a85b2e46cb7d03a7b0491252857609754a7b42` |
