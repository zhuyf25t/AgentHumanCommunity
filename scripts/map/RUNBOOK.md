# 生成与检查大礼堂测试地图

在仓库根目录运行以下命令。脚本使用 Node 内置模块，工单 003 的实测版本为 Node 24.11.1。

```powershell
node --test scripts/map/
node scripts/map/osm-to-tmj.mjs
node scripts/map/check-map.mjs
```

第一条通过目录入口加载 `map.test.mjs`，运行投影、几何、出生点和 PNG 测试。也可直接指定该测试文件。

生成命令从 `assets/map/osm/m0-auditorium.osm.json` 离线重建 TMJ、PNG 瓦片集与地图元数据。检查命令打印各类格数、路口、出生点、连通率和 ASCII 图，并将预览写入 `collab/reports/attachments/003/r1-map-preview.png`。任一约束未满足时，检查以退出码 1 结束。

## 刷新原始快照

```powershell
node scripts/map/osm-to-tmj.mjs --fetch
```

此命令会替换快照。脚本先通过 POST 找到园区内唯一匹配的建筑，按外环顶点求中心。每一环首尾重合的端点只计一次。脚本按中心向东西各扩 150 米、南北各扩 125 米，更新查询中的 bbox，再次 POST 并原样保存响应字节。地图取查询框中央的 200×150 米。主服务不可用时，脚本向工单指定的备用端点重试。

需要代理时，Node 24.11.1 可用 `NODE_USE_ENV_PROXY=1` 和当前环境已配置的 `HTTPS_PROXY`。获取新快照后，同步核对 `assets/map/ATTRIBUTION.md` 的快照时间与端点。冻结地形优先级、出生点选择规则和检查阈值见工单 003。
