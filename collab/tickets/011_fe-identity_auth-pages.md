# 011 · 登录与注册页（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | fe-identity |
| 依赖 | 007（DONE：`identity/register`、`login`、`logout` 已进入 `contract/openapi.json` 与 `frontend/src/generated/**`；会话 Cookie；CSRF；错误体为 `CommandError`）；006（DONE：世界页与 `PlayerCardHud`）；000（DONE：`httpClient`、`sessionStore`、`useLoadSession`、`commandState`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

浏览器里能注册、登录、登出：`/register` 与 `/login` 两个像素风表单页；成功后进入世界页，左上角玩家卡片显示自己的 handle 和"登出"按钮；未登录时世界页照常显示（`未登录`），并在玩家卡片里给出"登录 / 注册"入口。

## 2. 背景与已定规则

- README §11（数据分层：会话在 `sessionStore`；URL 只在 `AppRouter` 解析）、§11.1（视觉风格）、§7.9（`CommandState` / `Failure`）、§13.2（写请求带 `X-AHC-CSRF: 1`，`httpClient` 已统一处理）。
- **未登录不重定向**：世界页在未登录时保持现状（`e2e/m0-world.spec.ts` 必须不改动就通过）；只在玩家卡片里出现两个链接。
- **错误提示**（中文，显示在表单下方 `data-testid="auth-error"`）：

| 服务器返回 | 提示 |
|---|---|
| `Conflict("email")` | 这个邮箱已经注册过了 |
| `Conflict("handle")` | 这个 handle 已被占用 |
| `Unauthenticated`（登录） | 邮箱或密码不正确 |
| `Invalid` | 请检查填写的内容 |
| `transport` 失败 | 网络或服务器异常，请稍后再试 |

- 提交前在客户端做同样的格式检查（与后端 opaque 类型一致：邮箱格式、handle `^[a-z0-9_]{3,20}$`、密码 8–128 位），不通过时不发请求、在对应字段下显示提示。服务器仍是最终裁决者。

## 3. 允许修改的文件（白名单）

- `frontend/src/app/AppRouter.tsx`（加 `/login`、`/register`）
- `frontend/src/pages/auth/LoginPage/**`、`frontend/src/pages/auth/RegisterPage/**`（新建）
- `frontend/src/pages/auth/functions/authForm.ts`、`authForm.test.ts`（新建：纯函数校验与错误文案映射）
- `frontend/src/infrastructure/contract.ts`（只追加 §4 的再导出）
- `frontend/src/infrastructure/httpClient.ts`（只追加 `postEmpty`，见 §4）
- `frontend/src/shared/stores/sessionStore.ts`（如需追加 `clearSession` 之类的导出）
- `frontend/src/pages/world/WorldPage/components/PlayerCardHud.tsx`（登录 / 注册链接、handle、登出按钮）
- `frontend/src/pages/world/WorldPage/hooks/useLoadSession.ts`（如需）
- `frontend/e2e/m1-auth.spec.ts`（新建）
- `collab/reports/011_rK.md`、`collab/reports/attachments/011/**`

不得修改：`frontend/src/generated/**`、`package*.json`、`orval.config.ts`、`e2e/m0-world.spec.ts`、`e2e/m1-map.spec.ts`、`playwright.config.ts`、任何后端文件。与 008 不重叠（008 只改后端、`contract/openapi.json` 与 `src/generated/**`）。

## 4. 冻结的签名

```ts
// infrastructure/contract.ts 追加（右侧为 orval 实际生成的名字，由你查找填写）
export type { RegisterRequest, LoginRequest } from "../generated/models";
export { /* 注册请求体校验器 */ as RegisterRequestSchema, /* 登录请求体校验器 */ as LoginRequestSchema } from "../generated/validators";

// infrastructure/httpClient.ts 追加：无请求体的 POST（带 CSRF 头），期望 204 / 空体
export function postEmpty(path: string): Promise<Outcome<null>>;

// pages/auth/functions/authForm.ts
export type FieldErrors = Partial<Record<"email" | "password" | "handle", string>>;
export function checkRegister(input: { email: string; password: string; handle: string }): FieldErrors;   // 空对象 = 通过
export function checkLogin(input: { email: string; password: string }): FieldErrors;
export function failureMessage(failure: Failure, mode: "login" | "register"): string;                  // §2 的文案表
```

- 页面提交前用 `RegisterRequestSchema` / `LoginRequestSchema` 再校验一次请求体（与生成的契约一致）。
- 登录 / 注册成功：`setSession({ kind: "signedIn", actor })`，导航到 `/`。登出：`postEmpty("/api/v1/identity/logout")`，成功后 `setSession({ kind: "anonymous" })`。
- `data-testid`：`auth-email`、`auth-password`、`auth-handle`、`auth-submit`、`auth-error`、`field-error-<字段>`、`hud-login-link`、`hud-register-link`、`hud-logout`；`session-label` 保持原义（登录后显示 handle）。

## 5. 行为规格

| # | 场景 | 期望 |
|---|---|---|
| F1 | `checkRegister` / `checkLogin` 的边界（handle 2/3/20/21 位、含大写；密码 7/8/128/129 位；邮箱无 @） | 单元测试逐条覆盖 |
| F2 | `failureMessage` 对 §2 表中每一种输入 | 返回表中文案 |
| F3 | 未登录打开 `/` | `session-label` = `未登录`；`hud-login-link`、`hud-register-link` 可见；无 `hud-logout` |
| F4 | 注册新账号 | 跳到 `/`，`session-label` = handle，`hud-logout` 可见；刷新页面后仍是登录态（Cookie 生效） |
| F5 | 登出 | `session-label` = `未登录`；刷新后仍未登录 |
| F6 | 错误密码登录 | 停留在 `/login`，`auth-error` = `邮箱或密码不正确` |
| F7 | 用同一 handle、新邮箱注册 | `auth-error` = `这个 handle 已被占用` |
| F8 | 客户端校验不通过（handle 含大写） | 不发出请求（Playwright 断言没有对 `register` 的请求），显示 `field-error-handle` |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不在 localStorage / sessionStorage 中存任何凭证（会话只靠 HttpOnly Cookie）。
- 不改世界页其他组件的行为与 `data-testid`。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 F1、F2） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`，`npx playwright test e2e/m1-auth.spec.ts`（Chromium，1440×900；账号名每次随机） | F3–F8 全部通过 | 测试输出；`rK-auth-register.png`、`rK-auth-world-signed-in.png`、`rK-auth-error.png` |
| A5 | 同一环境运行未修改的 `e2e/m0-world.spec.ts` 与 `e2e/m1-map.spec.ts` | 都通过 | 测试输出 |
| A6 | A5 会覆盖 `collab/reports/attachments/000/` 与 `006/` 的截图：先复制到本工单附件目录（`rK-regression-*`），再 `git restore` 原文件 | 工作区干净 | `status` 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明。
- 写明 `RegisterRequestSchema`、`LoginRequestSchema` 对应的生成名。
- 若受测时 008 已合入 `origin/work`，写明 T 中包含的 008 提交；若未合入也写明。
