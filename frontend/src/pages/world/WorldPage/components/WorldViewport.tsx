// 世界画布区域。M0 是占位底纹 + 居中的角色标记；M1 起由 infrastructure/pixi/WorldRenderer 绘制真实地图。
import type { CommandState } from "@/shared/commandState";
import type { WorldInfo } from "@/infrastructure/contract";

type Props = { load: CommandState<WorldInfo> };

function statusText(load: CommandState<WorldInfo>): string {
  switch (load.kind) {
    case "idle":
    case "submitting":
      return "正在读取世界信息…";
    case "succeeded":
      return `地图 ${load.result.map.width}×${load.result.map.height} 格 · 版本 ${load.result.map.version}`;
    case "failed":
      return load.failure.kind === "command" ? `世界信息读取失败：${load.failure.error.kind}` : `世界信息读取失败：${load.failure.message}`;
  }
}

export function WorldViewport({ load }: Props) {
  return (
    <main data-testid="world-viewport" className="world-placeholder absolute inset-0">
      <div className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 border-2 border-ink bg-human" aria-label="你" />
      <p data-testid="world-status" className="pixel-panel absolute bottom-24 left-1/2 -translate-x-1/2 px-2 py-1 text-xs">
        {statusText(load)}
      </p>
    </main>
  );
}
