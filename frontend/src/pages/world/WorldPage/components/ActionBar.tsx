// 左下角动作栏 + 键位提示（README §11.1）。M0 只有「穿越」可用（打开大地图）。

type Props = { onOpenBigMap: () => void };

const later = "将在后续里程碑接入";

export function ActionBar({ onOpenBigMap }: Props) {
  return (
    <nav data-testid="action-bar" className="pixel-panel absolute bottom-3 left-3 p-2">
      <div className="flex gap-1.5">
        <button type="button" className="pixel-button" disabled title={later}>聊天</button>
        <button type="button" className="pixel-button" disabled title={later}>画圈</button>
        <button type="button" className="pixel-button" disabled title={later}>搭话</button>
        <button type="button" className="pixel-button" onClick={onOpenBigMap}>穿越 ␣</button>
        <button type="button" className="pixel-button" disabled title={later}>驱赶</button>
        <button type="button" className="pixel-button" disabled title={later}>托管</button>
      </div>
      <p className="mt-1 text-[11px] opacity-70">WASD 移动 · 空格 大地图 · Esc 关闭</p>
    </nav>
  );
}
