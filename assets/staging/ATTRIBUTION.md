# 清华园像素地图

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL)

地图数据及其衍生地理数据库按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。图上的边界和入口为游戏设定，不能用于实地导航。查询和原始响应随校区源稿保存，路径相对于 `assets/campuses/thu/`。

## 大礼堂区

- `auditorium` · 大礼堂 way 33457842 · 2026-11-29T05:30:05Z · revision = 0
- 端点 `https://overpass-api.de/api/interpreter`
- 查询 `scenes/auditorium-outdoor/source.overpass.ql`
- 快照 `scenes/auditorium-outdoor/source.osm.json`
- 每格 2 米见方，向东、向南为正。保留原项目 100 × 75 格地图的道路、广场、草地、建筑、树林和水面，按通行和视线整理为三类逻辑格。前景单独承载树冠。

## 校园总图

- 清华大学 relation 7469216 · 2026-12-12T17:52:21Z · revision = 0
- 取数自 `maps.mail.ru` 的 Overpass 镜像
- 查询 `atlas/source.overpass.ql`
- 快照 `atlas/source.osm.json.gz`
- 取自原项目校园图册的 919 × 1140 格地形和配色。只保留无注记的底图，按大礼堂及近春园原地标位置绘制可选范围。片区范围与实际开放状态由各自的清单控制。

## 像素素材

地貌、八款校园角色和总图来自 AgentHumanCommunity 的原创绘图代码，Copyright (c) 2026 Zhu Yifan，按项目 MIT 许可使用。新绘夜航鸮、说明和图层拆分沿用项目许可。
