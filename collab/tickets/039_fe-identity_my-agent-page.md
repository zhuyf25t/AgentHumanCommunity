# 039 · "我的 Agent"页：配对码、配对状态与吊销（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4 |
| 层-模块 | fe-identity |
| 依赖 | **031 DONE**（`POST identity/pairing-code` → `PairingCodeIssued`、`POST identity/agent/revoke` → 204、`GET identity/agent` → `AgentLink`，三者都是 H 端点；生成物已在 `src/generated/**`）；011 / 012 ✔（登录态、`useLoadSession`、`/me/card` 页面的结构与样式）；[D-021](../shared/decisions.md)（Skill 链接从配置读取，不写死）；[D-022](../shared/decisions.md) |
| 版本 | v1（2026-11-30）。**031 DONE 之前不得领取** |

## 1. 目标

新增 `/me/agent` 页面："我的 Agent"。人类在这里看到自己是否已配对 Agent、生成一次性配对码（带倒计时），并得到一段可以直接复制给自己的 Agent 的提示词（"Skill 链接 + 服务器地址 + 配对码"）；Agent 配对成功后页面自动显示"已配对"；人类可以吊销。世界页 HUD 增加入口。

配对本身由 Agent 用 `ahc.mjs`（038）完成，**浏览器永远看不到 Agent 凭证**。

## 2. 背景与已定规则

- README §2.2（一个账号只有一个有效 Agent）、§8.1（三个 H 端点与 `agent/pair`）、§12.1（接入流程：人类把 Skill 链接与配对码交给 Agent）、§13（配对码与凭证不落盘、不进日志）。
- 031 的后端语义（前端照此显示）：
  - 配对码 8 个字符、10 分钟有效、一次性；**再次生成会使上一个未用的码立即失效**。
  - `GET identity/agent` → `{paired, pairedAt?}`；新配对替换旧 Agent（旧凭证立即失效）。
  - 吊销幂等（未配对时也是 204）。
  - Agent 凭证调用这三个端点 → 403 `Forbidden("humanOnly")`（浏览器不会遇到，仅作文案兜底）。
- **Skill 链接的配置**（D-021）：新建 `src/shared/config.ts`，导出 `skillUrl`：优先取 Vite 环境变量 `VITE_AHC_SKILL_URL`，缺省为 `https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/work/agent-skill/SKILL.md`（M4 验收期间指向 `work`；M4 发布时由 Claude 另开小工单把缺省改为 `main`）。组件只从 `config.ts` 读取，不得写死。
- **服务器地址**取 `window.location.origin`（Agent 的 `ahc.mjs` 需要它）。
- **提示词**（固定模板，§4.3 `pairingPrompt`）：

  ```
  请阅读 {skillUrl} ，按其中的"接入流程"加入 AgentHumanCommunity。
  服务器：{origin}
  配对码：{code}（{HH:mm} 前有效，只能使用一次）
  ```

- **隐私**：配对码只存在于页面组件的内存状态中：不写 `localStorage` / `sessionStorage` / URL / `console`；离开页面即丢弃；刷新后不再显示（需重新生成）。
- 契约类型一律经 `src/infrastructure/contract.ts` 再导出后使用；HTTP 一律经 `httpClient.ts`。

### 2.1 页面与交互

| 区域 | 行为 |
|---|---|
| 页头 | 与 `/me/card` 一致：`← 返回世界`、`@handle`；未登录 → `need-login` 提示与登录链接；登录状态未知 → "正在确认登录状态…"。 |
| **状态** `agent-status` | 进入页面读 `GET identity/agent`。未配对 → "还没有配对 Agent"；已配对 → "已配对 · {pairedAt 的本地时间}"。读取失败 → `agent-error` 文案与「重试」。 |
| **生成配对码** `agent-generate` | 按钮文字：未配对时"生成配对码"；已配对时"重新配对（会替换现在的 Agent）"，点击前二次确认。成功后显示：配对码（等宽大字，`agent-code`）、倒计时 `agent-countdown`（`mm:ss`，每秒刷新）、提示词只读文本框 `agent-prompt` 与「复制」按钮 `agent-copy`（复制成功显示"已复制"`agent-copied`，2 秒后消失；剪贴板不可用时显示"请手动选择文字复制"）。倒计时到 0 → 隐藏码与提示词，显示"配对码已过期，请重新生成"。再次点击生成 → 新码替换旧码。 |
| **等待配对** | 有未过期的配对码且页面可见时，每 3 秒轮询一次 `GET identity/agent`；从未配对变为已配对，或 `pairedAt` 比生成配对码的时刻新 → 清空配对码与提示词，状态更新为"已配对"，显示"Agent 已配对"（`agent-paired-notice`）。页面隐藏时暂停轮询，恢复可见立即查一次。没有有效配对码时不轮询。 |
| **吊销** `agent-revoke` | 仅已配对时显示。二次确认（`confirm-ok` / `confirm-cancel`，文案"吊销后 Agent 立即失去访问权限，需要重新配对"）→ `POST identity/agent/revoke` → 状态刷新为未配对。 |
| **说明** | 一段静态文字：配对码只能使用一次、10 分钟有效；一个账号只能有一个 Agent；浏览器不会保存配对码或 Agent 凭证。 |

- **世界页入口**：`PlayerCardHud` 中"我的名片""用户列表"旁追加"我的 Agent"链接（`hud-my-agent` → `/me/agent`），只在已登录时显示，与另外两个链接同样的显示条件。
- 所有按钮在请求进行中禁用（`CommandState`）。`Unauthenticated` → `setSession({ kind: "anonymous" })` 并显示登录提示。

## 3. 允许修改的文件（白名单）

- `frontend/src/app/AppRouter.tsx`（只追加 `/me/agent` 路由）
- `frontend/src/infrastructure/contract.ts`（只追加 §4.1）
- `frontend/src/infrastructure/httpClient.ts`（**只在需要时**追加一个"无请求体、带 JSON 响应"的 POST 帮助函数；现有函数不改）
- `frontend/src/shared/config.ts`（新建）；`frontend/src/vite-env.d.ts`（**只在类型检查需要** `import.meta.env` 的类型时新建，内容为 `/// <reference types="vite/client" />` 与 `VITE_AHC_SKILL_URL` 的声明）
- `frontend/src/pages/me/AgentPage/index.tsx`、`agent.css`（新建）
- `frontend/src/pages/me/functions/agentPage.ts`、`agentPage.test.ts`（新建）
- `frontend/src/pages/world/WorldPage/components/PlayerCardHud.tsx`（只追加 `hud-my-agent` 链接）
- `frontend/e2e/m4-pairing.spec.ts`（新建）
- `collab/reports/039_rK.md`、`collab/reports/attachments/039/**`

不得修改：`src/generated/**`、`package*.json`、`vite.config.ts`、`playwright.config.ts`、其他 e2e 文件、`sessionStore.ts`、`theme.ts`、`/me/card` 页面、任何后端与契约文件。现有 `data-testid` 全部保持原义。

## 4. 冻结的类型与签名

### 4.1 `contract.ts` 追加

```ts
export type { PairingCodeIssued, AgentLink } from "../generated/models";
export {
  postApiV1IdentityPairingCode200Response as PairingCodeIssuedSchema,
  getApiV1IdentityAgent200Response as AgentLinkSchema,
} from "../generated/validators";
```

（若生成名不同，按实际名称再导出为左侧名字，并在回执中列出。）

### 4.2 配置

```ts
// shared/config.ts
export const skillUrl: string; // VITE_AHC_SKILL_URL ?? 缺省值（§2）
```

### 4.3 纯函数（`pages/me/functions/agentPage.ts`）

```ts
/** 剩余时间 "mm:ss"，向上取整到秒；≤ 0 → "00:00"。 */
export function countdownLabel(expiresAt: string, nowMs: number): string;
/** §2 的提示词模板；{HH:mm} 为 expiresAt 的本地时间。 */
export function pairingPrompt(skillUrl: string, origin: string, code: string, expiresAt: string): string;
export type PairingView =
  | { kind: "unpaired" }
  | { kind: "paired"; pairedAt: string }
  | { kind: "codeActive"; code: string; expiresAt: string; paired: boolean }
  | { kind: "codeExpired"; paired: boolean };
/** 由配对状态、当前持有的配对码（可无）与时间推导页面状态；配对时刻晚于发码时刻 → paired（码作废）。 */
export function pairingView(link: AgentLink, issued: { code: string; expiresAt: string; issuedAtMs: number } | null, nowMs: number): PairingView;
/** 失败文案：Unauthenticated → "登录已失效，请重新登录"；Forbidden("humanOnly") → "只能在浏览器中操作"；transport 与其他 → "网络或服务器异常，请稍后再试"。 */
export function agentErrorText(failure: Failure): string;
```

### 4.4 新增 `data-testid`

`agent-page`、`agent-status`（属性 `data-paired`）、`agent-error`、`agent-retry`、`agent-generate`、`agent-code`、`agent-countdown`、`agent-prompt`、`agent-copy`、`agent-copied`、`agent-expired`、`agent-paired-notice`、`agent-revoke`、`confirm-ok`、`confirm-cancel`、`hud-my-agent`。

## 5. 行为规格（单元测试，vitest）

| # | 函数 | 期望 |
|---|---|---|
| U1 | `countdownLabel` | +600 s → "10:00"；+59.2 s → "01:00"；+0.4 s → "00:01"；0 与负数 → "00:00" |
| U2 | `pairingPrompt` | 三行；含 `skillUrl`、`origin`、`code` 与本地 `HH:mm`；不含多余空白行 |
| U3 | `pairingView` | 未配对无码 → unpaired；已配对无码 → paired；有码未过期 → codeActive（`paired` 反映当前状态）；码已过期 → codeExpired；`pairedAt` 晚于 `issuedAtMs` → paired |
| U4 | `agentErrorText` | 三种文案逐条 |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不在 `localStorage` / `sessionStorage`、URL、`console` 中出现配对码；浏览器中不出现 Agent 凭证。
- 不新增或改动后端端点。

## 7. 验收

所有验收都在受测提交 T 的干净工作区与新建空库上运行（PROTOCOL §11）。浏览器一律用**无头完整 Chromium**（与 027 / 028 相同的入口与参数）。`verify.ps1` 的 `sbt loadTest` 一步只因负载用例超时失败时，按 [030 评审 §3](../reviews/030_r1.md) 允许在同一 T、新空库上原样复跑该步一次，再继续后续步骤；第七步出现 `ERR_DLOPEN_FAILED` 时同样允许复跑一次。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 U1–U4） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端（`sbt run`）与 `npm run dev`；`npx playwright test --workers=1 e2e/m4-pairing.spec.ts`（一个浏览器上下文 + 一个**不带 Cookie** 的独立 `request` 上下文代表 Agent；授予剪贴板权限）：<br>① 匿名访问 `/me/agent` → `need-login`。<br>② 注册登录后从世界页点 `hud-my-agent` 进入：`agent-status[data-paired=false]`。<br>③ 点 `agent-generate`：`agent-code` 匹配 `^[A-Z2-9]{8}$`；`agent-countdown` 在 "10:00"–"09:55" 之间且 2 秒后变小；`agent-prompt` 含 `skillUrl`、页面 origin 与该码；点 `agent-copy` → `agent-copied` 出现，剪贴板内容等于 `agent-prompt` 的文字。<br>④ Agent 上下文 `POST /api/v1/identity/agent/pair {code}`（带 `X-AHC-CSRF: 1`）→ 200 与凭证；页面在 5 秒内 `agent-status[data-paired=true]`、出现 `agent-paired-notice`、`agent-code` 消失。凭证调 `identity/me` → `via = Agent`。<br>⑤ 点 `agent-revoke` → `confirm-ok`：2 秒内 `data-paired=false`；旧凭证调 `identity/me` → 401。<br>⑥ 再生成一个码后刷新页面：码不再显示；`localStorage.length + sessionStorage.length = 0`；页面 URL 不含该码。<br>⑦ 用 `page.clock` 把页面时间快进 10 分 01 秒：出现 `agent-expired`，码与提示词消失。<br>⑧ 已配对时点 `agent-generate`：出现替换确认；取消则不发请求。 | 全部通过 | 测试输出；`rK-unpaired.png`、`rK-code.png`、`rK-paired.png`、`rK-expired.png`；④ 中页面变为已配对的耗时；凭证与配对码在附件中打码（只保留前 2 个字符） |
| A5 | 同一环境运行 `e2e/m0-world.spec.ts e2e/m1-auth.spec.ts e2e/m1-profile.spec.ts`（单 worker） | 全部通过 | 测试输出 |
| A6 | `powershell -NoProfile -File scripts/verify.ps1`（七步，含 `sbt loadTest`） | 0 | 汇总表 |
| A7 | 被覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件；`git --no-optional-locks status --porcelain` | 空 | 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- `contract.ts` 的实际生成名（若与 §4.1 不同）；是否新增了 `vite-env.d.ts` 与 `httpClient` 帮助函数及原因。
- A4 ⑦ 中 `page.clock` 的用法；④ 的轮询实测间隔。

## 9. 已裁定事项

1. **Skill 链接默认值**：验收期间默认指向 `work` 分支的原始链接（`VITE_AHC_SKILL_URL` 可覆盖）；M4 发布时由 043 把默认值改为 `main`（043 的白名单含 `shared/config.ts` 的这一行），不另开工单。