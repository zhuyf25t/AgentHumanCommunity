# 065 A2 · 27 个浏览器 spec 的执行索引

| 版本 | 产品提交 |
| --- | --- |
| M1 | `32712c3988877683cb698f9e99a32feeebc7e63e` |
| M2 | `1a412a3aae6dcdac850bcf0cac2d78a143601501` |
| M3 | `dfe08ac8105ee03ca14b10451995b37730d12c72` |
| 最终候选 M4 | `576664353b84f1de6d4c8578423efae25b98ee03` |

表中使用实际运行的产品版本。用户允许在最终候选重新执行 A5 后沿用 A2 证据。结果为 Playwright 通过数 / 执行数，并列出各次退出码。M3 两项布局复跑用同一驱动 `51d26f0b180e1880f43191116423adf10e99382d`。驱动改写和保留的原断言见 [回执 §5](../../065_r2.md#5-测试驱动)。

## Legacy（16 套）

| Spec | 实际受测产品 | 执行方式 | 通过 / 执行与退出码 | 证据 |
| --- | --- | --- | --- | --- |
| `diag-hidden-movement.spec.ts` | M2 | 原版隔离诊断，分别运行开发、生产入口及对照模式 | 开发重放、热更新、生产重放各 1/1，退出 0。开发、生产对照各 0/1，退出 1。带服务端追踪的开发对照复跑同样退出 1，服务端同窗口实录 37 条 Walk，浏览器两处各记 37 条 unknown | [开发重放](r2-a2-legacy-diag-dev-replay.zip) · [热更新](r2-a2-legacy-diag-dev-hot.zip) · [开发对照](r2-a2-legacy-diag-dev-control.zip) · [生产重放](r2-a2-legacy-diag-prod-replay.zip) · [生产对照](r2-a2-legacy-diag-prod-control.zip) · [帧分类对照](r2-a2-legacy-diag-control-baseline.txt) |
| `m0-world.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m0-world.zip) |
| `m1-auth.spec.ts` | M1 | 原版结果沿用 | 4/4，退出 0 | [完整运行](r1-a2-legacy-m1-auth.zip) · [沿用依据](r2-a2-legacy-reuse.txt) |
| `m1-map.spec.ts` | M2 | 原版 | 1/2，退出 1。地图画布旧颜色断言失败 | [完整运行](r2-a2-legacy-m1-map.zip) · [基线对照](r1-a2-legacy-m1-map-baseline.txt) |
| `m1-presence.spec.ts` | M2 | 原版 | 3/3，退出 0 | [完整运行](r2-a2-legacy-m1-presence.zip) |
| `m1-profile.spec.ts` | M2 | 原版 | 3/3，退出 0 | [完整运行](r2-a2-legacy-m1-profile.zip) |
| `m1-walk.spec.ts` | M2、M3 | M2 原版；M3 费用文案作布局等价调整后复跑 | M2 0/1，退出 1。M3 0/1，退出 1，费用与落点、接管和双人 Roster 已走完，停在原纯橙色像素断言 | [两版实录](r2-a2-legacy-m1-walk.zip) · [像素及基线对照](r2-a2-legacy-m1-walk-baseline.txt) |
| `m1-ws.spec.ts` | M1 | 原版结果沿用 | 5/5，退出 0 | [完整运行](r1-a2-legacy-m1-ws.zip) · [沿用依据](r2-a2-legacy-reuse.txt) |
| `m2-load.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m2-load.zip) |
| `m3-acceptance.spec.ts` | M2、M3 | M2 原版；M3 先打开通讯录再读同一对象的布局等价复跑 | M2 0/1，退出 1。M3 首次 0/1，退出 1；同一驱动重跑 1/1，退出 0，九个阶段通过 | [各次完整运行](r2-a2-legacy-m3-acceptance.zip) |
| `m3-circles.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m3-circles.zip) |
| `m3-friends.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m3-friends.zip) |
| `m4-acceptance.spec.ts` | M2 | A5 使用候选已合入的布局等价断言；其余按原断言分组运行 | A5 1/1、presence 6/6、A14 1/1，各退出 0 | [A5](r2-a2-legacy-m4-acceptance-a5.zip) · [presence](r2-a2-legacy-m4-acceptance-presence.zip) · [A14](r2-a2-legacy-m4-acceptance-a14.zip) |
| `m4-delegation.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m4-delegation.zip) |
| `m4-pairing.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-legacy-m4-pairing.zip) |
| `m4-relay.spec.ts` | M2 | 原版 | 0/1，退出 1。第二个角色出生格使前置断言失败，后续业务阶段未执行 | [完整运行](r2-a2-legacy-m4-relay.zip) · [出生点对照](r2-a2-legacy-m4-relay-baseline.txt) |

Legacy 汇总按每个入口的有效终态计入 22 次执行，34 个通过、5 个失败、0 个跳过。中间及复跑尝试保留在各 ZIP。 [Legacy 原始结果及退出码](r2-a2-legacy-results.json)

## M4.5（6 套）

| Spec | 实际受测产品 | 执行方式 | 通过 / 执行与退出码 | 证据 |
| --- | --- | --- | --- | --- |
| `m45-agent-cli.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m45-agent-cli.zip) |
| `m45-circle-invite.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m45-circle-invite.zip) |
| `m45-grid.spec.ts` | M2 | 原版 | 6/6，退出 0 | [完整运行](r2-a2-m45-grid.zip) |
| `m45-owner-ask.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m45-owner-ask.zip) |
| `m45-qa-model.spec.ts` | M1 | 真实模型原版结果沿用 | 1/1，退出 0 | [完整运行](r1-a2-m45-qa-model.zip) · [M4.5 原始索引](r1-a2-m45-index.json) |
| `m45-qa-world.spec.ts` | M2 | 原版 | 3/4，退出 1。十人 WASD 的原确认 p95 为 308.050 ms，门槛为 150 ms；第 3 名角色终点断言失败 | [运行 01](r2-a2-m45-qa-world-01.zip) · [运行 02](r2-a2-m45-qa-world-02.zip) · [夹具和延迟归属](r2-a2-m45-a6-ownership.md) |

[M4.5 原始结果及退出码](r2-a2-m45-index.json)

## M5 与 059（5 套）

| Spec | 实际受测产品 | 执行方式 | 通过 / 执行与退出码 | 证据 |
| --- | --- | --- | --- | --- |
| `059-block.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m5-originals.zip) |
| `059-home.spec.ts` | M2 | 原版 | 2/2，退出 0 | [完整运行](r2-a2-m5-originals.zip) |
| `059-repel.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m5-originals.zip) |
| `m5-permanent-friends.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m5-originals.zip) |
| `m5-permanent-groups.spec.ts` | M2 | 原版 | 1/1，退出 0 | [完整运行](r2-a2-m5-originals.zip) |

仓库 27 套之外，另有 M2 的真实圈与永久群入口、061 真后端私聊与世界/主页双向消息，以及 062 跨系统私网 HTTP 验收。[圈和永久群](r2-a2-m5-contacts.zip) · [061 A2](r2-a2-m5-061-a2.zip) · [061 A3](r2-a2-m5-061-a3.zip) · [062 跨系统验收](r2-a6-run.json)
