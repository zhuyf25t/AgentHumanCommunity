# 004 · 后端读取大礼堂地图：MapLoader → WalkGrid

<!-- 工单由 Claude 编写；Codex 不得修改本文件（PROTOCOL §3）。 -->

| 项 | 值 |
|---|---|
| 里程碑 | M1 |
| 层-模块 | be-world |
| 依赖 | 003（DONE：`assets/map/m0-auditorium.tmj`，gid 1–7 与 tileset 属性 `terrain` / `walkable`、地图属性 `version` / `spawnX` / `spawnY` / `attribution`）；000（DONE：`MapMeta`、`Tile`、`WorldInfo`、`GameRules`） |
| 版本 | v1（2026-11-29） |

## 1. 目标

后端能把 `assets/map/m0-auditorium.tmj` 读成一个经过校验的 `LoadedMap`（真实的 `MapMeta` + 可行走网格），并提供 `WorldApi.live`。本工单**不**接入 `Main`、不读环境变量（由 009 装配，届时加 `AHC_MAP_PATH`）。

## 2. 背景

- README §2.1（地图来源、1 格 = 2 米、可行走 / 障碍类别）、§7.4、§7.0 规则 7（新类型须登记——本工单的类型由 Claude 同步登记到 README §7.4，标注"内部类型，不出现在 API 中"）。
- 地物类别与 gid 的对应以 tileset 中每个 tile 的 `terrain` 属性为准，不得按 gid 数值硬编码（工单 003 §4.1）。

## 3. 允许修改的文件（白名单）

- `backend/src/main/scala/ahc/services/world/objects/WalkGrid.scala`（新建：`Terrain`、`WalkGrid`、`LoadedMap`）
- `backend/src/main/scala/ahc/infrastructure/MapLoader.scala`（新建）
- `backend/src/main/scala/ahc/services/world/api/WorldApi.scala`（只在 `object WorldApi` 中追加 `live`；`m0Placeholder` 保留不动）
- `backend/src/test/scala/ahc/services/world/objects/WalkGridSpec.scala`（新建）
- `backend/src/test/scala/ahc/infrastructure/MapLoaderSpec.scala`（新建）
- `collab/reports/004_rK.md`、`collab/reports/attachments/004/**`

与 001（`build.sbt`、`AppConfig`、`Database`、`Main`、迁移）、002（`ContractExport`、`FramesSpec`、前端）、005（`Vitals`、`Movement`）、006（前端）均无重叠。

## 4. 冻结的类型与签名

```scala
package ahc.services.world.objects

/** 地物类别（README §2.1）。内部类型，不出现在 API 中。名字与 tmj 中 tile 属性 `terrain` 的值逐字相同。 */
enum Terrain(val walkable: Boolean): // [FROZEN]
  case Grass    extends Terrain(true)
  case Path     extends Terrain(true)
  case Road     extends Terrain(true)
  case Plaza    extends Terrain(true)
  case Building extends Terrain(false)
  case Trees    extends Terrain(false)
  case Water    extends Terrain(false)

/** 地图网格：按行存储，(0,0) 为西北角。构造只能经过 `WalkGrid.from`，保证尺寸一致。 */
final class WalkGrid private (val width: Int, val height: Int, cells: IArray[Terrain]): // [FROZEN]
  /** 地图外 → None。 */
  def terrainAt(tile: Tile): Option[Terrain]
  /** 地图外 → false。 */
  def isWalkable(tile: Tile): Boolean
  /** 各类别格数（用于校验与测试）。 */
  def counts: Map[Terrain, Int]

object WalkGrid: // [FROZEN]
  /** cells.length 必须等于 width × height，且宽高为正；否则 Left(原因)。 */
  def from(width: Int, height: Int, cells: Seq[Terrain]): Either[String, WalkGrid]

/** 读取并校验过的地图：`meta` 原样进入 `WorldInfo`，`grid` 供移动、寻路、穿越判定。 */
final case class LoadedMap(meta: MapMeta, grid: WalkGrid) // [FROZEN]
```

```scala
package ahc.infrastructure

object MapLoader: // [FROZEN]
  /** 纯函数：tmj 文本 → LoadedMap。任何不满足 §5 的地方都返回 Left(人类可读的原因)。 */
  def parse(json: String): Either[String, LoadedMap]
  /** 以 UTF-8 读取文件后调用 parse；Left 时以 IllegalArgumentException(原因) 失败。 */
  def load(path: java.nio.file.Path): IO[LoadedMap]
```

```scala
// WorldApi 伴生对象中追加：
  /** M1：地图来自 MapLoader；数值仍是 GameRules.default。 */
  def live(map: LoadedMap): WorldApi // [FROZEN]
```

## 5. 行为规格

`MapLoader.parse` 依次校验，遇到第一处不满足即返回 `Left`：

| # | 条件 | 来源 |
|---|---|---|
| 1 | 是合法 JSON；`orientation == "orthogonal"`；`infinite == false` | 顶层 |
| 2 | `tilewidth == tileheight`，作为 `MapMeta.tileSize` | 顶层 |
| 3 | 恰好一个 `type == "tilelayer"` 且 `name == "terrain"` 的图层；其 `width`/`height` 与顶层一致；`data` 长度 = width × height | `layers` |
| 4 | 恰好一个 tileset（内嵌，不支持外部 `.tsx`）；每个 tile 有字符串属性 `terrain`（必须是 `Terrain` 的某个名字）与布尔属性 `walkable`（必须等于该 `Terrain.walkable`） | `tilesets[0]` |
| 5 | `data` 中每个 gid：`gid - firstgid` 是 tileset 中某个 tile 的 `id`。gid 为 0 或带翻转标志位（≥ `0x20000000`）→ Left | `data` |
| 6 | 地图属性 `version`（字符串、非空）、`spawnX`、`spawnY`（整数）、`attribution`（字符串、非空）都存在 | `properties` |
| 7 | 出生点在地图内且可行走 | — |

成功时：`MapMeta(version, width, height, tileSize, Tile(spawnX, spawnY), attribution)`；`grid` 由 data 转换而来。

`WorldApi.live(map).info` = `WorldInfo(map.meta, GameRules.default)`。

## 6. 禁止事项

- 不修改 `Main.scala`、`AppConfig.scala`、`ApiRouter.scala`、`WorldRoutes.scala`（装配与环境变量属于 009）。
- 不新增依赖（用已有的 circe-parser）。
- 不修改 `assets/map/**`。
- 不按 gid 数值硬编码类别。

## 7. 验收

所有验收都在受测提交 T 的干净工作区上运行（PROTOCOL §11）。

| # | 命令 / 操作 | 期望结果 | 证据 |
|---|---|---|---|
| A1 | `cd backend; sbt compile` | 退出码 0 | 末 10 行 |
| A2 | `sbt "testOnly ahc.services.world.objects.WalkGridSpec ahc.infrastructure.MapLoaderSpec"` | 全部通过；用例覆盖下面 A3–A5 | 测试摘要 |
| A3 | `MapLoaderSpec` 读取真实文件 `../assets/map/m0-auditorium.tmj` | `meta` = `version "m0-auditorium-20261129"`、100×75、`tileSize 16`、`spawn (61,35)`、`attribution "© OpenStreetMap contributors (ODbL)"`；`counts` = Grass 2992、Path 1372、Road 0、Plaza 232、Building 1187、Trees 1186、Water 531（与 003 r2 一致）；`terrainAt(Tile(50,37)) == Some(Building)`；`isWalkable(Tile(61,35))`；`terrainAt(Tile(-1,0)) == None`、`isWalkable(Tile(100,0)) == false` | 测试名列表 |
| A4 | `MapLoaderSpec` 用内联的小 tmj（例如 3×2）逐条触发 §5 的 7 种失败 | 每种都返回 `Left`，且原因文本互不相同 | 测试名列表 |
| A5 | `WalkGridSpec` | `from` 尺寸不符 → Left；宽或高 ≤ 0 → Left；`terrainAt` 行优先下标正确（非正方形网格上验证） | 测试名列表 |
| A6 | `sbt test`（按 runbook 启动 Postgres） | 全部通过（含 000、001 的测试） | 测试摘要 |

## 8. 回执要求

- 回执头部写明受测提交 T（完整 SHA）与干净工作区证明（模板 §1）。
- 列出 `MapLoader.parse` 的 7 条 Left 原因文本。
