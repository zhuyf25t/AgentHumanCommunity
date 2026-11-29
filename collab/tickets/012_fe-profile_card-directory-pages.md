# 012 · 我的名片与用户列表页（前端）

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | fe-profile |
| 依赖 | 008（DONE：`profile/card`、`profile/directory` 已在契约与 `src/generated/**` 中）；011（DONE：登录态、`sessionStore`、`AppRouter`、`PlayerCardHud`、`pages/auth/**`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

登录用户可以在 `/me/card` 编辑自己的名片（显示名、像素形象、一句话简介、标签），在 `/people` 分页浏览所有玩家的名片。世界页左上角玩家卡片多两个入口。

## 2. 背景与已定规则

- README §7.3（`CardFace` 字段与限制）、§3.3（名片是公开数据）、§11（数据分层；URL 只在 `AppRouter` 解析）、§11.1（像素风）。
- 未登录访问这两个页面：显示"请先登录"与登录链接（不自动重定向）。
- 客户端校验与后端一致：显示名 1–16 字（按 Unicode 码点）、简介 ≤ 140 字、标签每个 1–12 字、最多 8 个、不可重复。不通过时不发请求。
- 像素形象只显示 8 个枚举名对应的占位色块与中文名（Scholar 学者、Runner 跑者、Painter 画家、Coder 程序员、Musician 乐手、Gardener 园丁、Cyclist 骑行者、Dreamer 做梦的人）；真正的精灵图在后续工单。
- 用户列表：每页 20 条（服务器决定），"下一页"按钮用 `next`；"回到第一页"清空游标。游标只放在页面状态里，不放进 URL。
- 名片保存失败的文案：`Invalid` → 请检查填写的内容；`Unauthenticated` → 登录已失效，请重新登录；`transport` → 网络或服务器异常，请稍后再试。
- 顺带（评审 011_r1）：把 `pages/auth/LoginPage/AuthForm.tsx` 与 `auth.css` 移到 `pages/auth/components/`，两个页面都从那里导入；行为与 `data-testid` 不变。

## 3. 允许修改的文件（白名单）

- `frontend/src/app/AppRouter.tsx`（加 `/me/card`、`/people`）
- `frontend/src/pages/me/CardPage/**`（新建）
- `frontend/src/pages/people/DirectoryPage/**`（新建）
- `frontend/src/pages/me/functions/cardForm.ts`、`cardForm.test.ts`（新建：纯函数校验）
- `frontend/src/pages/auth/**`（只做 §2 末条的移动与导入路径调整）
- `frontend/src/infrastructure/contract.ts`（只追加 §4 的再导出）
- `frontend/src/pages/world/WorldPage/components/PlayerCardHud.tsx`（登录后加"我的名片""用户列表"两个链接）
- `frontend/e2e/m1-profile.spec.ts`（新建）
- `collab/reports/012_rK.md`、`collab/reports/attachments/012/**`

不得修改：`src/generated/**`、`package*.json`、其他 e2e 文件、任何后端文件。与 009 不重叠（009 改后端、契约、生成物与 `m0-world.spec.ts` 的一行）。

## 4. 冻结的签名

```ts
// infrastructure/contract.ts 追加（右侧为实际生成名）
export type { CardFace, PlayerCard, DirectoryPage, Sprite } from "../generated/models";
export { /* PUT card 请求体 */ as CardFaceSchema, /* GET/PUT card 响应 */ as PlayerCardSchema, /* GET directory 响应 */ as DirectoryPageSchema } from "../generated/validators";

// pages/me/functions/cardForm.ts
export type CardFields = { displayName: string; sprite: Sprite; bio: string; tags: string[] };
export type CardErrors = Partial<Record<"displayName" | "bio" | "tags", string>>;
export function checkCard(fields: CardFields): CardErrors;            // 空对象 = 通过
export function parseTags(text: string): string[];                   // 以逗号或空白分隔，去掉首尾空白与空项，保持顺序
export const spriteLabels: Readonly<Record<Sprite, string>>;          // §2 的中文名
```

- `data-testid`：`card-display-name`、`card-sprite-<枚举名>`、`card-bio`、`card-tags`、`card-save`、`card-saved`（保存成功提示）、`card-error`、`card-field-error-<字段>`；`directory-card`（每张名片一个）、`directory-next`、`directory-first`；`hud-my-card`、`hud-people`；`need-login`。
- 打开 `/me/card` 时先 `GET profile/card/{自己的 accountId}` 填充表单（没写过名片时是服务器派生的默认名片）。

## 5. 行为规格

| # | 场景 | 期望 |
|---|---|---|
| C1 | `checkCard` 边界：显示名 0 / 16 / 17 码点（含中文与 emoji）；简介 140 / 141；标签 8 / 9 个、重复、13 字 | 单元测试逐条覆盖 |
| C2 | `parseTags("  画画, 园艺  跑步,,")` | `["画画", "园艺", "跑步"]` |
| C3 | 新注册账号打开 `/me/card` | 显示名 = handle 前 16 字符，形象 = 学者，简介与标签为空 |
| C4 | 修改全部字段并保存 → 刷新页面 | `card-saved` 出现；刷新后表单显示新内容 |
| C5 | 9 个标签点保存 | 不发请求，`card-field-error-tags` 出现 |
| C6 | 两个账号存在时打开 `/people` | 至少两张 `directory-card`，显示显示名、handle、形象名、标签；页面上没有任何邮箱文本 |
| C7 | 用户超过 20 个时 | 第一页 20 张，`directory-next` 可用；点击后显示其余；`directory-first` 回到第一页（测试可先用 API 批量注册 21 个账号） |
| C8 | 未登录打开 `/me/card` 与 `/people` | 显示 `need-login` 与登录链接 |
| C9 | 世界页登录后 | `hud-my-card`、`hud-people` 可见且可跳转；未登录时不显示 |

## 6. 禁止事项

- 不新增依赖；不手改生成物；不把邮箱显示在任何新页面上。
- 不改动世界页其他组件。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd frontend; npm ci` | 0，锁文件不变 | 输出摘要 |
| A2 | `npm run typecheck`；`npm test` | 0；全部通过（含 C1、C2） | 用例名 |
| A3 | `npm run build` | 0 | 输出摘要 |
| A4 | 空库启动真实后端与 `npm run dev`，`npx playwright test e2e/m1-profile.spec.ts` | C3–C9 全部通过 | 测试输出；`rK-card-edit.png`、`rK-directory.png` |
| A5 | 同一环境运行未修改的 `e2e/m1-auth.spec.ts`、`e2e/m1-map.spec.ts`；以及 `e2e/m0-world.spec.ts`（若 T 中已含 009 的补丁则期望 (61, 35)，否则 (50, 37)——在回执中写明） | 都通过 | 测试输出 |
| A6 | A4、A5 覆盖的截图先复制到本工单附件目录，再 `git restore` 原文件 | 工作区干净 | `status` 输出 |

## 8. 回执要求

- 受测提交 T 与干净工作区证明；写明 T 是否包含 009 的提交。
- 写明 `CardFaceSchema` 等三个再导出对应的生成名。
