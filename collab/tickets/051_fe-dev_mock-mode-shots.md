# 051 · 前端模拟模式 `/dev/world`、组件陈列 `/dev/ui` 与一键截图

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M4.5 |
| 层-模块 | fe-dev |
| 依赖 | 048 DONE（需要它的新契约类型：`AvatarView.tile`、`Facing`、`Route`、`visionRadius`） |
| 版本 | v1（2026-12-01） |

## 1. 目标

不启动后端与数据库，也能在浏览器里打开一个**完整、可操作**的世界页（假数据），并一条命令产出固定场景的截图。这是 M4.5 视觉迭代与验收的基础（README §18.5，D-051）。

## 2. 背景

- Claude 不能在本机运行前端，只能看截图；Claude 的视觉层（`frontend/src/ui/**`、`frontend/src/art/**`、`frontend/src/styles.css`）通过本工单的截图来评审。
- `frontend/src/ui/Gallery.tsx` 由 Claude 编写并持续更新（默认导出一个无 props 的组件，陈列所有 `ui/**` 组件的样例）。你只负责给它一个路由，**不修改它**。

## 3. 允许修改的文件（白名单）

- `frontend/src/dev/**`（新建）
- `frontend/src/app/AppRouter.tsx`
- `frontend/src/pages/world/WorldPage/index.tsx` 与 `frontend/src/pages/world/WorldPage/hooks/**`（只为加入 §5.2 的数据源切换点）
- `frontend/e2e/dev-shots.spec.ts`（新建）、`frontend/playwright.config.ts`（仅在需要新 project 时）
- `frontend/package.json`（只新增脚本 `"shots"`，不加依赖）
- `collab/reports/051_*`、`collab/reports/attachments/051/**`

## 4. 冻结的接口

```ts
// frontend/src/dev/scenes.ts
export type SceneName = "crowd" | "quiet" | "agent" | "bigmap" | "chat";   // [FROZEN]
export const sceneNames: readonly SceneName[];                              // [FROZEN] 与上面同序
```

## 5. 行为规格

### 5.1 路由（只在 `import.meta.env.DEV` 为真时注册）

| 路径 | 内容 |
|---|---|
| `/dev/world?scene=<SceneName>` | 用该场景的假数据渲染真正的 `WorldPage` |
| `/dev/ui` | 渲染 `@/ui/Gallery` 的默认导出 |

生产构建中这两个路径不存在（`vite build` 的产物里搜不到 `dev/scenes`）。

### 5.2 数据源切换

`WorldPage` 接受可选参数 `source: "live" | { mock: SceneName }`（默认 `"live"`，现有行为不变）。`mock` 时：

- 不建立 WebSocket、不发 HTTP；所有 store 由 `frontend/src/dev/fixtures/<scene>.ts` 一次性写入。
- **命令在本地模拟**：WASD 与点击寻路按 README §18.2 在本地走（含视野与雾，用 048 的 `visibleTiles`）；发消息追加到当前会话并标「人类」；搭话、画圈、托管切换在本地改变状态并给出与真实服务器相同形状的结果。
- 假玩家每 2–4 秒随机走一格（让画面「活着」）；`chat` 场景中假玩家每 5 秒在当前会话里说一句预设的话。

### 5.3 场景

| 场景 | 内容 |
|---|---|
| `crowd` | 自己在出生点（人类模式，MP 72）；视野内 6 人（3 人类、3 Agent，覆盖 8 种 `Sprite` 中的 6 种）；1 个绿圈（Forming）、1 个黄圈（Settled Open）；1 条待处理的搭话邀请；聊天面板有 3 个会话，其中 2 个有未读 |
| `quiet` | 自己一人，站在建筑旁（验证雾与遮挡） |
| `agent` | 托管为 Agent 的 Monitor 视图：角色在 `SeekCrowd` 中走动；闸门打开；HP 80 |
| `bigmap` | 同 `crowd`，但大地图已打开、选中一个格子 |
| `chat` | 同 `crowd`，聊天面板展开在一个圈聊上，有 30 条历史消息（人类、Agent、系统三种标签都有，含一条带 `ContainsUrl` 标记的消息） |

假数据里的名字、简介全部虚构，不使用真实人物。

### 5.4 截图

`npm run shots`：启动 Vite 开发服务器（若未启动），用 Playwright Chromium 依次打开 `/dev/ui` 与 5 个场景，在 **1366×768** 与 **2560×1440** 下各截一张（场景打开后等待 1.5 秒），写入 `frontend/.shots/<viewport>/<name>.png`（加入 `.gitignore` 需要 Claude 补丁——本工单先写到 `.scratch/shots/`，它已被忽略）。脚本退出码 0 且共 12 张图。

## 6. 禁止事项

- 不修改 `frontend/src/ui/**`、`frontend/src/art/**`、`frontend/src/styles.css`。
- 不为模拟模式改动任何 store 的公开接口；只使用它们已导出的 `setXxx`。
- 不引入新依赖（不加 MSW 等）。

## 7. 验收

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `scripts/verify.ps1` | 退出码 0 | 关键输出 |
| A2 | `npm run shots` | 退出码 0；12 张 PNG | 全部 12 张图放入附件（`r1-<viewport>-<name>.png`） |
| A3 | 在 `/dev/world?scene=crowd` 按住 D、点击一个可达格、发一条消息 | 角色移动、消息出现；Network 面板没有任何 `/api` 或 `/ws` 请求 | 截图 + Network 截图 |
| A4 | `vite build` 后在 `dist/` 中搜索 `scenes` 与 `fixtures` | 无结果 | 命令输出 |
| A5 | 现有 e2e（048 改写后的版本） | 通过 | 输出 |

## 8. 回执要求

- 12 张截图必须附上——这是 Claude 评审视觉层的唯一依据。
- 「疑问与提议」中列出模拟模式里你无法完全模拟的行为。
