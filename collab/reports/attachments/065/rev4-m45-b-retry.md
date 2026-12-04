# 065 r4 · B-only 独立复测

独立 B 复测使用 `7d356927863a03298bfd72d4e62c5532009f5483` 和同一冻结驱动 `aa546a83663e5d678c18f5c418d609599a81e082`。启动副本只把运行阶段改为 B，经 Vite、同一套 JVM 探针和独立空库。10 个角色各按键至少 60 秒。原 Playwright 退出 **1**，确认 p95 **171.022 ms**，2,358 / 2,366 严格覆盖（99.66%），8 项缺配、1 次未归属 Correction、9/10 个终点一致。独立复算与该场联合器一致。4,435 个测量窗内的 Status 全部跨层对齐。独立复测与原同批 A/B 分别保留。[独立复算](rev4-m45-b-retry-audit.json) · [原同批 A/B](rev4-m45-evidence.md)

八个缺项均为模型合法输入，下一 Walk 发出前无 Status 或 Correction。原始零基帧分别是玩家 1 的 35，玩家 2 的 32，玩家 3 的 31，玩家 4 的 34、60，玩家 7 的 71，玩家 8 的 36、47。玩家 7 的帧 144 收到未归属 Correction `(30,40)`，随后 Status 同格。WebSocket 缺少请求号，无法仅凭后到的 Status 确定哪一步得到确认。

唯一终点差为玩家 7。中心 `(34,38)`，模型终点 `(34,37)`，Chromium 和页面均显示 `(33,37)`。该角色首个捕获 Status 是帧 1，位置 `(34,38)`、朝东，最后是帧 718，位置 `(33,37)`、朝东，二者相隔 60,723.652 ms。逐帧摘录包含两个端点与 Correction 周围的上下文。

同一连接的分段 p95 为 JVM 提交 → Vite 2.918 ms、Vite → Chromium 41.298 ms、Chromium → 页面 0.784 ms。测试端口在完成后释放。

## 复现与复算

实际十人复测仍执行冻结 `m45-qa-world.spec.ts` 的 `055 A6`，启动使用计划内的 `-Phase performance` 和只运行 B 的副本。复测包保留启动计划、一行调度差异、原退出记录和完整 WASD 线帧。线帧源文件为 6,000,932 字节，分片粒度不超过 850 KB。用主证据包中的 `analysis/qa-065v11-pack.py` 还原到新的空目录，随后可从重建的线帧和地形离线重算确认及 p95。[复测分片清单](rev4-m45-b-retry-evidence-index.json) · [复测 ZIP](rev4-m45-b-retry-receipt-01.zip)

```powershell
py -3 <环境包脚本目录>/qa-065v11-pack.py --prefix rev4-m45-b-retry --dest collab/reports/attachments/065 --restore .scratch/rev4-b-retry-replay
@'
from pathlib import Path
import json
import runpy
p = Path('.scratch/rev4-b-retry-replay')
a = runpy.run_path(str(p / 'analysis/qa-065v11-audit.py'))
raw = a['read_json'](p / 'B/evidence/a6-wasd-frames.json')
walkable = a['map_grid'](p / 'source/assets/map/m0-auditorium.tmj')
result, _ = a['browser_results'](raw, walkable)
print(json.dumps(result, indent=2))
'@ | py -3 -
```
