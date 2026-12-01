# 043 测试计数附件

候选 T2 为 `cf2a889e3fe6dc4c3109b6f5bf921b05e777dc77`。本表使用脱敏公开结果，保留失败、跳过与按裁定验收的原始区别。

## A3 八步及独立后端负载

| 步骤 | 耗时（秒） | 原始退出码 | 结果 |
| --- | ---: | ---: | --- |
| 1. `sbt test` | 241.07 | 0 | 367/367，36 个 Spec |
| 2. `sbt loadTest` | 26.61 | 0 | 5/5 |
| 3. 契约导出 | 17.61 | 0 | 生成契约与清单 |
| 4. `npm run gen:api` | 11.40 | 0 | 生成前端类型 |
| 5. `npm run typecheck` | 15.47 | 0 | 类型检查完成 |
| 6. `npm test` | 4.84 | 0 | 208/208，18 个文件 |
| 7. `npm run build` | 1.17 | 1 | `ERR_DLOPEN_FAILED` |
| 7. 原样补跑 | 9.596 | 0 | 按工单允许补跑一次 |
| 8. `node --test agent-skill/test/` | 9.877 | 0 | 原脚本因第七步失败中止，在构建补跑通过后首次执行，21/21 |
| D-040 独立 `sbt loadTest` | 27.652 | 0 | 独立新空库，5/5 |

初始 `verify.ps1` 整体耗时 318.605 秒，退出 1。见 [A3 八步记录](r1-t2-a1-a4.txt)。

## 后端逐 Spec

三列均为实际执行用例数，0 表示该次负载配置未选中。普通、内嵌负载、独立负载均无失败、错误或跳过。

| Spec | 普通 | 内嵌负载 | 独立负载 |
| --- | ---: | ---: | ---: |
| `ahc.ContractSchemaSpec` | 7 | 0 | 0 |
| `ahc.ContractToolsSpec` | 10 | 0 | 0 |
| `ahc.infrastructure.MapLoaderSpec` | 12 | 0 | 0 |
| `ahc.infrastructure.MigrationSpec` | 2 | 0 | 0 |
| `ahc.infrastructure.RateLimiterSpec` | 8 | 0 | 0 |
| `ahc.infrastructure.RateLimitHttpSpec` | 9 | 0 | 0 |
| `ahc.services.agent.AgentSpec` | 22 | 0 | 0 |
| `ahc.services.agent.objects.ViewRenderSpec` | 2 | 0 | 0 |
| `ahc.services.chat.ChatSpec` | 17 | 0 | 0 |
| `ahc.services.chat.objects.MessageChainSpec` | 5 | 0 | 0 |
| `ahc.services.chat.objects.RiskFlagsSpec` | 8 | 0 | 0 |
| `ahc.services.identity.IdentitySpec` | 12 | 0 | 0 |
| `ahc.services.identity.objects.PasswordHashSpec` | 3 | 0 | 0 |
| `ahc.services.identity.PairingSpec` | 13 | 0 | 0 |
| `ahc.services.profile.objects.CardRulesSpec` | 3 | 0 | 0 |
| `ahc.services.profile.ProfileSpec` | 10 | 0 | 0 |
| `ahc.services.realtime.AgentAvatarSpec` | 13 | 0 | 0 |
| `ahc.services.realtime.EventBusSpec` | 5 | 1 | 1 |
| `ahc.services.realtime.GateSpec` | 16 | 0 | 0 |
| `ahc.services.realtime.GatewaySpec` | 13 | 1 | 1 |
| `ahc.services.realtime.objects.FramesSpec` | 20 | 0 | 0 |
| `ahc.services.realtime.objects.RosterViewSpec` | 2 | 0 | 0 |
| `ahc.services.realtime.objects.TabSessionsSpec` | 11 | 0 | 0 |
| `ahc.services.realtime.RelaySpec` | 10 | 1 | 1 |
| `ahc.services.social.CircleSpec` | 16 | 0 | 0 |
| `ahc.services.social.SocialSpec` | 15 | 0 | 0 |
| `ahc.services.world.MoveToSpec` | 24 | 0 | 0 |
| `ahc.services.world.objects.AgentStateSpec` | 6 | 0 | 0 |
| `ahc.services.world.objects.MovementSpec` | 10 | 0 | 0 |
| `ahc.services.world.objects.PathFinderSpec` | 10 | 0 | 0 |
| `ahc.services.world.objects.PresenceSpec` | 9 | 0 | 0 |
| `ahc.services.world.objects.VitalsSpec` | 8 | 0 | 0 |
| `ahc.services.world.objects.WalkGridSpec` | 3 | 0 | 0 |
| `ahc.services.world.WorldSpec` | 19 | 2 | 2 |
| `ahc.shared.JsonConventionsSpec` | 11 | 0 | 0 |
| `ahc.shared.KeyedLocksSpec` | 3 | 0 | 0 |
| **合计** | **367** | **5** | **5** |

见 [普通测试](r1-t2-suite-counts.txt)、[内嵌负载](r1-t2-suite-counts.txt)、[独立负载](r1-t2-suite-counts.txt)。

## 前端逐测试文件

| `frontend/` 下相对路径 | 通过 |
| --- | ---: |
| `src/infrastructure/contract.test.ts` | 4 |
| `src/infrastructure/wsFrames.test.ts` | 22 |
| `src/pages/auth/functions/authForm.test.ts` | 28 |
| `src/pages/me/functions/agentPage.test.ts` | 14 |
| `src/pages/me/functions/cardForm.test.ts` | 13 |
| `src/pages/world/WorldPage/functions/bigMapState.test.ts` | 2 |
| `src/pages/world/WorldPage/functions/chat.test.ts` | 5 |
| `src/pages/world/WorldPage/functions/circles.test.ts` | 18 |
| `src/pages/world/WorldPage/functions/delegation.test.ts` | 5 |
| `src/pages/world/WorldPage/functions/liveReducer.test.ts` | 8 |
| `src/pages/world/WorldPage/functions/mapProjection.test.ts` | 10 |
| `src/pages/world/WorldPage/functions/pilot.test.ts` | 19 |
| `src/pages/world/WorldPage/functions/relay.test.ts` | 10 |
| `src/pages/world/WorldPage/functions/social.test.ts` | 42 |
| `src/shared/map/camera.test.ts` | 1 |
| `src/shared/map/terrainPixels.test.ts` | 1 |
| `src/shared/map/tiledMap.test.ts` | 4 |
| `src/shared/stores/mpStore.test.ts` | 2 |
| **合计（18 个文件）** | **208** |

见 [Vitest 计数](r1-t2-suite-counts.txt)。

## Skill 逐用例

`agent-skill/test/ahc.test.mjs` 21 项通过，失败、取消、跳过及 todo 均为 0。

| 用例 | 覆盖 |
| --- | --- |
| T1 | pair normalizes the code and caches the manifest byte for byte |
| T2 | an invalid pairing code exits 12 without writing a token |
| T3 | profile.card substitutes the path parameter and sends only Bearer [redacted] |
| T4 | chat.history uses query parameters and has no request body |
| T5 | chat.send attaches Bearer, CSRF, and JSON and prints an empty 204 as {} |
| T6 | world.info does not send Authorization even with a local credential |
| T7 | four usage errors exit 2 before sending any request |
| T8 | 423 reports both gate blockers and suggests wait-gate |
| T9 | 429 shows retryAfterMs for RateLimited and handles Cooldown |
| T10 | other HTTP errors exit 12 and bound non-JSON output to 200 bytes |
| T11 | a closed server exits 13 with or without a cached manifest |
| T12 | wait-gate reports AgentOffline twice and returns on its third poll |
| T13 | wait-gate --timeout 1 exits 10 if the gate remains closed |
| T14 | normalized local-only text and keywords block all tested write tools |
| T15 | missing or malformed profile warns once and still sends |
| T16 | pairing into two AHC_HOME directories keeps credentials isolated |
| T17 | journal records exactly three metadata lines without request or response bodies |
| T18 | audit every stdout, stderr, and journal snapshot from T1 through T17 |
| T19 | buildRequest assembles minimum valid inputs for every manifest tool |
| T20 | agent.observe sends wait and ack and uses a wait + 10s timeout |
| T21 | CLI imports only node: modules and has no agent-skill/package.json |

见 [Node 测试计数](r1-t2-suite-counts.txt)。

## A12 首轮 E2E 逐文件

耗时为 Playwright 报告时间。另列原始失败、跳过和退出码，D-042 的复验另行合并。

| `frontend/e2e/` 文件 | 通过 | 失败 | 跳过 | 耗时（秒） | 退出码 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `m0-world.spec.ts` | 1 | 0 | 0 | 4.738 | 0 |
| `m1-map.spec.ts` | 2 | 0 | 0 | 11.901 | 0 |
| `m1-auth.spec.ts` | 4 | 0 | 0 | 20.559 | 0 |
| `m1-profile.spec.ts` | 3 | 0 | 0 | 25.676 | 0 |
| `m1-ws.spec.ts` | 5 | 0 | 0 | 199.397 | 0 |
| `m1-walk.spec.ts` | 1 | 0 | 0 | 20.253 | 0 |
| `m3-friends.spec.ts` | 1 | 0 | 0 | 59.479 | 0 |
| `m3-circles.spec.ts` | 1 | 0 | 0 | 140.290 | 0 |
| `m3-acceptance.spec.ts` | 1 | 0 | 0 | 133.950 | 0 |
| `m4-pairing.spec.ts` | 0 | 1 | 0 | 5.660 | 1 |
| `m4-delegation.spec.ts` | 1 | 0 | 0 | 75.398 | 0 |
| `m1-presence.spec.ts` | 0 | 1 | 2 | 3.875 | 1 |
| **合计** | **20** | **2** | **2** |  |  |

`m4-pairing` 的 `work` 旧断言按 D-042 判定为预期变化。D-042 允许的单次单文件复验已经完成，P1/P2/P3 全部通过，用例分别用时 360.459、105.059、122.032 秒。见 [A12 逐文件原始记录](r1-t2-a12.zip)、[公开回归摘要](r1-t2-a12.zip)。

## 其他 E2E 运行

| 范围 | 文件 | 原始用例数与状态 | 耗时和依据 |
| --- | --- | --- | --- |
| T2 A6–A9 | `m4-acceptance.spec.ts` | 5/6 通过，A9 1 项原始失败，D-041 按同格通过 | Playwright 665.612 秒，命令退出 1。P1/P2/P3 360.570/90.926/87.194 秒；A7 39.898 秒、A8 7.586 秒、A9 61.481 秒。见 [用例记录](r1-t2-a6-a9.zip)。 |
| T2 A5/A10 首轮与 D-042 | `m4-acceptance.spec.ts` 的真人验收 | 首轮 A5 单次执行退出 1、A10 未到达；D-042 **pending** | [首轮步骤](r1-t2-a5-steps.txt) 记录 115.324 秒后第三步失败。 |
| T2 A13 | `m2-load.spec.ts` | **pending**，L1–L6 是场景断言编号 | 正式运行数据待独立汇总。 |
| 原 T A14 | `m4-acceptance.spec.ts`，筛选 `@043-a14` | 1/1 | 8.5 秒，命令 10.308 秒、退出 0。见 [浏览器摘要](r1-a14-dist-comparison.txt)。 |
