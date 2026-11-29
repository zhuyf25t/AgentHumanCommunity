export function OccupiedNotice({ onTakeOver }: { onTakeOver: () => void }) {
  return (
    <div
      data-testid="occupied-notice"
      role="dialog"
      aria-modal="true"
      aria-labelledby="occupied-title"
      className="absolute inset-0 z-30 grid place-items-center bg-ink/60"
    >
      <section className="pixel-panel grid justify-items-center gap-4 p-6">
        <h2 id="occupied-title" className="text-base">已在另一个窗口游玩</h2>
        <button autoFocus type="button" data-testid="take-over" className="pixel-button" onClick={onTakeOver}>
          在此接管
        </button>
      </section>
    </div>
  );
}
