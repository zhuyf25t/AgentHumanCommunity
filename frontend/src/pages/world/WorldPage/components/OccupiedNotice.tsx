// 同一账号在另一个窗口操控角色时，这个窗口只能旁观；可以一键在这里接管（README §7.4）。
import { PixelIcon } from "@/ui/PixelIcon";

export function OccupiedNotice({ onTakeOver }: { onTakeOver: () => void }) {
  return (
    <div
      data-testid="occupied-notice"
      role="dialog"
      aria-modal="true"
      aria-labelledby="occupied-title"
      className="absolute inset-0 z-30 grid place-items-center bg-[rgb(6_10_14/0.72)] p-4 backdrop-blur-[2px]"
    >
      <section className="pixel-panel grid max-w-sm justify-items-center gap-3 !bg-panel-solid p-6 text-center">
        <PixelIcon name="world" className="h-8 w-8 text-muted" />
        <h2 id="occupied-title" className="m-0 text-base font-bold">已在另一个窗口游玩</h2>
        <p className="m-0 text-sm text-muted">同一时间只有一个窗口能操控角色。在这里接管后，另一个窗口会改为旁观。</p>
        <button autoFocus type="button" data-testid="take-over" className="pixel-button !min-h-10 !bg-human !px-5 !font-bold !text-[#1d1206]" onClick={onTakeOver}>
          在此接管
        </button>
      </section>
    </div>
  );
}
