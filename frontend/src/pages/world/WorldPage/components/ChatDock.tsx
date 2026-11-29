// 右下角聊天窗（README §11.1）。M0 只展示作者标签的三种样式；M3 起显示真实会话。
import { palette } from "@/shared/theme";

const labels = [
  { text: "人类", color: palette.human },
  { text: "Agent", color: palette.agent },
  { text: "系统", color: palette.system },
] as const;

export function ChatDock() {
  return (
    <section data-testid="chat-dock" className="pixel-panel absolute bottom-3 right-3 w-80 p-2">
      <h2 className="mb-1 text-sm">聊天</h2>
      <p className="text-[11px] opacity-60">暂无会话。</p>
      <div className="mt-2 flex gap-3 text-[11px]">
        {labels.map((label) => (
          <span key={label.text} className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 border-2 border-ink" style={{ background: label.color }} />
            {label.text}
          </span>
        ))}
      </div>
    </section>
  );
}
