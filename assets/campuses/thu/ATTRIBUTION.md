# 清华园像素地图

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL)

地图数据及其衍生地理数据库按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。图上的边界和入口为游戏设定，不能用于实地导航。查询和原始响应随校区源稿保存，路径相对于 `assets/campuses/thu/`。

## 大礼堂区

- `auditorium` · 大礼堂 way 33457842 · 2026-11-29T05:30:05Z · revision = 0
- 端点 `https://overpass-api.de/api/interpreter`
- 查询 `scenes/auditorium-outdoor/source.overpass.ql`
- 快照 `scenes/auditorium-outdoor/source.osm.json`
- 大礼堂主场景保留 100 × 75 格。校园室外图统一采用北向上的方格，每格 16 像素，地面跨度约 4.01 米。自西向东、自北向南为正。建筑、道路、水域与林地按通行和视线整理为三类逻辑格。

## 校园总图

- 清华大学 relation 7469216 · 2026-12-12T17:52:21Z · revision = 0
- 取数自 `maps.mail.ru` 的 Overpass 镜像
- 查询 `atlas/source.overpass.ql`
- 快照 `atlas/source.osm.json.gz`
- 校界、道路、河岸和建筑平面取自地理数据。另用 [OpenStreetMap API](https://api.openstreetmap.org/api/0.6/map) 于 2026-12-15T19:20:55.927Z 的清华园周边数据补绘附属建筑、入口及部分校园设施。
- 总图和室外图使用同一投影。总图约 1 米每像素，室外图约 4 像素每米。地标高度、门洞、屋檐、楼梯、树木和通道按角色尺寸及像素可读性做了取舍。各区的出入口、室内陈设与查看文字为游戏设计。

## 像素素材

原有角色与原始校园资料来自 AgentHumanCommunity，Copyright (c) 2026 Zhu Yifan，按项目 MIT 许可使用。

校园日常的八款形象重新绘制，保留原有角色编号与夜航鸮素材。新增黄色、模型和 Agent 主题像素角色。模型及工具名称只用于说明设计主题，这些角色均为本项目独立设计。校园总图、地标、场景与本次绘制的角色像素画沿用项目许可。
