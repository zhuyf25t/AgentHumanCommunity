// 名片弹窗（主人反馈 2026-12-08）：在聊天、通讯录、请求里点名字或头像，看对方的公开名片。
// 世界里点角色仍用定位在角色旁边的 PlayerPopover（那里还有搭话、驱赶等动作）。
import { useEffect, useRef } from "react";
import { AboutBlock, CampusLine, TitleBadge } from "@/shared/CampusBadges";
import { SpriteFace } from "@/shared/SpriteFace";
import { useCards } from "@/shared/stores/cardStore";
import { closeCard, useCardDialog } from "@/shared/stores/cardDialogStore";
import { setChat, useChat } from "@/shared/stores/chatStore";
import { useSocial } from "@/shared/stores/socialStore";
import { usePlayerNames } from "../hooks/usePlayerNames";

export function CardDialogHost() {
  const accountId = useCardDialog();
  return accountId ? <CardDialog key={accountId} accountId={accountId} /> : null;
}

function CardDialog({ accountId }: { accountId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  usePlayerNames([accountId]);
  const entry = useCards().get(accountId);
  const card = entry?.kind === "known" ? entry.card : null;
  const { relations } = useSocial();
  const open = useChat().open;
  const friend = relations?.friends.find((f) => f.other === accountId);
  const blocked = relations?.blocked.includes(accountId) ?? false;
  const tie = blocked ? "已屏蔽" : friend ? (friend.tier.kind === "Permanent" ? "永久好友" : "临时好友") : "陌生";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} data-testid="card-dialog" data-account={accountId} aria-label="名片"
      className="pixel-panel fixed inset-0 m-auto h-fit w-[320px] max-w-[calc(100vw-2rem)] !bg-panel-solid p-4 text-sm text-text shadow-[0_20px_60px_rgb(0_0_0/0.55)] backdrop:bg-[rgb(6_10_14/0.6)] backdrop:backdrop-blur-[2px]"
      onCancel={(event) => { event.preventDefault(); closeCard(); }}
      onClick={(event) => { if (event.target === event.currentTarget) closeCard(); }}>
      <div className="grid gap-2.5">
        <header className="flex items-center gap-3">
          <SpriteFace sprite={card?.face.sprite ?? "Scholar"} className="h-14 w-14 rounded-[12px]" label="名片头像" />
          <div className="min-w-0">
            <h2 className="m-0 truncate text-base font-bold">{card?.face.displayName ?? (entry?.kind === "loading" ? "…" : accountId.slice(0, 8))}</h2>
            <p className="m-0 text-xs text-muted">@{card?.handle ?? "…"}</p>
            {card && <CampusLine face={card.face} />}
          </div>
        </header>
        {card?.face.title && <TitleBadge face={card.face} />}
        {card?.face.bio ? <p className="m-0 text-[13px] [overflow-wrap:anywhere]">{card.face.bio}</p>
          : card && <p className="m-0 text-[13px] text-muted">TA 还没有写简介。</p>}
        {card && <AboutBlock about={card.face.about} />}
        <div className="flex flex-wrap gap-1">
          {(card?.face.tags ?? []).map((tag) => <span key={tag} className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
          <span data-testid="card-dialog-tie" className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tie}</span>
        </div>
        <div className="mt-1 flex justify-end gap-1.5">
          {friend && !blocked && friend.conversation !== open && (
            <button type="button" data-testid="card-dialog-chat" className="pixel-button !bg-human !font-bold !text-[#1d1206]"
              onClick={() => { setChat((state) => ({ ...state, expanded: true, open: friend.conversation })); closeCard(); }}>私聊</button>
          )}
          <button type="button" data-testid="card-dialog-close" autoFocus className="pixel-button" onClick={closeCard}>关闭</button>
        </div>
      </div>
    </dialog>
  );
}
