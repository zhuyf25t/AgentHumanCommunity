// 左栏好友、右栏圈与群（README §2.5、§11.1）。M0 只有空状态；M3 起由 Relations 驱动。

function Section({ title, empty }: { title: string; empty: string }) {
  return (
    <div className="mb-2">
      <h3 className="mb-1 border-b-2 border-ink/30 text-xs">{title}</h3>
      <p className="text-[11px] opacity-60">{empty}</p>
    </div>
  );
}

export function FriendColumn() {
  return (
    <aside data-testid="friend-column" className="pixel-panel absolute left-3 top-[132px] w-48 p-2">
      <h2 className="mb-2 text-sm">好友</h2>
      <Section title="● 临时" empty="走近别人，点「搭话」。" />
      <Section title="● 永久" empty="临时好友双方确认后升级。" />
    </aside>
  );
}

export function ChannelColumn({ top }: { top: number }) {
  return (
    <aside data-testid="channel-column" className="pixel-panel absolute right-3 w-48 p-2" style={{ top }}>
      <h2 className="mb-2 text-sm">圈 / 群</h2>
      <Section title="● 临时（圈）" empty="在人群中「画圈」。" />
      <Section title="● 永久（群）" empty="由黄圈结成。" />
    </aside>
  );
}
