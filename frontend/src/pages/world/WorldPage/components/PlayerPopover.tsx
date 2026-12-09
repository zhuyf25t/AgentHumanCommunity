// 名片气泡（README §18.11、原型 P1）：点击画布上的角色打开；互动按钮只在这里出现。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import type { AvatarView, Tile } from "@/infrastructure/contract";
import { toCanvas } from "@/art/canvas";
import { spritePixels } from "@/art/sprites";
import { sendJson, sendJsonNoContent } from "@/infrastructure/httpClient";
import { socialClient } from "@/infrastructure/socialClient";
import { useCards } from "@/shared/stores/cardStore";
import { setChat } from "@/shared/stores/chatStore";
import { setDockView } from "@/shared/stores/dockViewStore";
import { recordSpend } from "@/shared/stores/mpStore";
import { useSession } from "@/shared/stores/sessionStore";
import { setSocial, useSocial } from "@/shared/stores/socialStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { socialErrorText } from "../functions/social";
import { newKey } from "@/shared/uuid";
import { AboutBlock, CampusLine, TitleBadge } from "@/shared/CampusBadges";

type Props = {
  accountId: string;
  at: { x: number; y: number };
  avatar: AvatarView | undefined;
  selfTile: Tile | null;
  onClose: () => void;
};

export function PlayerPopover({ accountId, at, avatar, selfTile, onClose }: Props) {
  const cards = useCards();
  const { relations } = useSocial();
  const rules = useWorldInfo()?.rules;
  const session = useSession();
  const me = session.kind === "signedIn" ? session.actor.account.id : null;
  const face = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);   // M6.3 举报玩家

  const entry = cards.get(accountId);
  const card = entry?.kind === "known" ? entry.card : null;
  const agent = avatar?.controller.kind === "Agent";
  const friend = relations?.friends.find((f) => f.other === accountId);
  const blocked = relations?.blocked.includes(accountId) ?? false;
  const tie = blocked ? "已屏蔽" : friend ? (friend.tier.kind === "Permanent" ? "永久好友" : "临时好友") : "陌生";
  const distance = avatar && selfTile ? Math.hypot(avatar.tile.x - selfTile.x, avatar.tile.y - selfTile.y) : null;
  const radius = rules?.interactRadius ?? 4;
  const tooFar = distance !== null ? Math.max(0, Math.ceil(distance - radius)) : 0;
  const hp = avatar?.controller.kind === "Agent" ? avatar.controller.hp : null;
  const repelFar = distance === null || distance > (rules?.repelRadius ?? 3);
  const myCircles = (relations?.circles ?? []).filter((circle) =>
    !circle.members.includes(accountId) && (circle.phase.kind === "Forming" || circle.phase.kind === "Proposed"
      || (circle.phase.kind === "Settled" && (circle.phase.openness === "Open" || circle.creator === me))));

  useLayoutEffect(() => {
    const ctx = face.current?.getContext("2d");
    if (ctx) { ctx.clearRect(0, 0, 16, 16); ctx.drawImage(toCanvas(spritePixels(card?.face.sprite ?? "Scholar", "S", 0)), 0, 0); }
  }, [card?.face.sprite]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const onDown = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) onClose(); };
    addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => addEventListener("mousedown", onDown), 0);   // 不把打开它的那次点击算作「点外面」
    return () => { removeEventListener("keydown", onKey); removeEventListener("mousedown", onDown); window.clearTimeout(timer); };
  }, [onClose]);

  async function greet() {
    if (!rules) return;
    setBusy(true);
    const sentAt = Date.now();
    const result = await socialClient.acquaint(accountId, newKey());
    setBusy(false);
    if (result.kind === "succeeded") { recordSpend(rules.acquaintCost, sentAt); setNote("已搭话，等待对方回应（10 分钟内有效）"); }
    else setNote(socialErrorText(result.failure));
  }
  /** 驱赶（README §2.6，工单 059）：只对 Agent 托管的角色，repelRadius 格内，消耗 MP。 */
  async function repel() {
    if (!rules) return;
    setBusy(true);
    const sentAt = Date.now();
    const result = await sendJson("POST", "/api/v1/world/repel", { target: accountId }, z.unknown());
    setBusy(false);
    if (result.kind === "succeeded") {
      recordSpend(rules.repelCost, sentAt);
      setNote(`已驱赶，对方 HP −${rules.repelDamage}；HP 归零会被送回出生点`);
    } else setNote(socialErrorText(result.failure));
  }
  async function toggleBlock() {
    setBusy(true);
    const result = blocked ? await socialClient.unblock(accountId) : await socialClient.block(accountId);
    setBusy(false);
    if (result.kind === "succeeded") {
      setNote(blocked ? "已解除屏蔽" : "已屏蔽：对方不能再向你搭话、邀请或发私聊");
      const fresh = await socialClient.relations();
      if (fresh.kind === "succeeded") setSocial((state) => ({ ...state, relations: fresh.result }));
    } else setNote(socialErrorText(result.failure));
  }
  async function report(reason: string) {
    setBusy(true);
    const result = await sendJsonNoContent("/api/v1/community/report", { account: accountId, reason });
    setBusy(false);
    setReporting(false);
    if (result.kind === "succeeded") setNote("已举报，管理员会查看；需要的话也可以屏蔽对方");
    else if (result.failure.kind === "command" && result.failure.error.kind === "Conflict") setNote("今天的举报次数用完了");
    else setNote("举报没有成功，请稍后再试");
  }
  async function invite(circleId: string, name: string) {
    setBusy(true);
    const result = await socialClient.inviteToCircle(circleId, accountId, newKey());
    setBusy(false);
    setPicking(false);
    setNote(result.kind === "succeeded" ? `已邀请进圈「${name}」：对方接受后走进圈就会加入` : socialErrorText(result.failure));
  }

  const left = Math.max(12, at.x + 16), top = Math.max(64, at.y - 40);
  return (
    <div ref={box} data-testid="player-popover" data-account={accountId} role="dialog" aria-label="名片"
      className="absolute z-30 grid w-[268px] gap-2.5 rounded-[14px] border border-line bg-panel-solid p-3 text-sm shadow-[0_10px_40px_rgb(0_0_0/0.5)]"
      style={{ left: `min(${left}px, calc(100% - 284px))`, top: `min(${top}px, calc(100% - 260px))` }}>
      <header className="flex items-center gap-2.5">
        <canvas ref={face} width={16} height={16} className="h-12 w-12 rounded-[10px] bg-raise [image-rendering:pixelated]" />
        <div className="min-w-0">
          <h3 className="m-0 truncate text-[15px] font-bold">{card?.face.displayName ?? accountId.slice(0, 8)}</h3>
          <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            @{card?.handle ?? "…"}
            <span className={`rounded-full px-1.5 text-[11px] ${agent ? "bg-agent/20 text-[#e39be7]" : "bg-human/20 text-human"}`}>{agent ? "Agent 托管中" : "人类"}</span>
          </p>
          {card && <CampusLine face={card.face} />}
        </div>
      </header>
      {card?.face.title && <TitleBadge face={card.face} />}
      {card?.face.bio && <p className="m-0 text-[13px] text-muted [overflow-wrap:anywhere]">{card.face.bio}</p>}
      {card && <AboutBlock about={card.face.about} />}
      {hp !== null && rules && (
        <div data-testid="popover-hp" className="flex items-center gap-1.5 text-xs">
          <span className="w-6 text-muted">HP</span>
          <div className="pixel-bar flex-1"><div className="h-full bg-hp" style={{ width: `${100 * Math.max(0, Math.min(1, hp / rules.hpMax))}%` }} /></div>
          <span className="w-14 text-right text-muted">{hp}/{rules.hpMax}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        {(card?.face.tags ?? []).map((tag) => <span key={tag} className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
        <span className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tie}</span>
      </div>
      {picking ? (
        <div className="grid gap-1.5">
          {myCircles.length === 0 && <p className="m-0 text-xs text-muted">你还没有可以拉人的圈。先在人群里画一个圈。</p>}
          {myCircles.map((circle) => (
            <button key={circle.id} type="button" data-testid="popover-pick-circle" className="pixel-button justify-start" disabled={busy}
              onClick={() => void invite(circle.id, circle.name)}>{circle.name}</button>
          ))}
          <button type="button" className="pixel-button" onClick={() => setPicking(false)}>返回</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {!friend && !blocked && (
            <button type="button" data-testid="popover-greet" className="pixel-button !bg-human !font-bold !text-[#1d1206]"
              disabled={busy || tooFar > 0} onClick={() => void greet()}>搭话</button>
          )}
          {friend && !blocked && (
            // 已经是好友：直接在右侧聊天面板打开和 TA 的私聊（私聊不受距离限制）。
            <button type="button" data-testid="popover-chat" className="pixel-button !bg-human !font-bold !text-[#1d1206]"
              onClick={() => { setChat((state) => ({ ...state, expanded: true, open: friend.conversation })); setDockView("list"); onClose(); }}>
              私聊</button>
          )}
          {!blocked && <button type="button" data-testid="popover-invite" className="pixel-button" disabled={busy}
            onClick={() => setPicking(true)}>邀请进圈</button>}
          {agent && hp !== null && (
            <button type="button" data-testid="popover-repel" className="pixel-button !text-hp" disabled={busy || repelFar}
              title={`消耗 ${rules?.repelCost ?? 10} MP，造成 ${rules?.repelDamage ?? 25} 点伤害`}
              onClick={() => void repel()}>驱赶{rules ? ` · ${rules.repelCost} MP` : ""}</button>
          )}
          <button type="button" data-testid="popover-block" className="pixel-button ml-auto !text-muted" disabled={busy}
            onClick={() => void toggleBlock()}>{blocked ? "解除屏蔽" : "屏蔽"}</button>
          <button type="button" data-testid="popover-report" className="pixel-button !text-muted" disabled={busy}
            aria-expanded={reporting} onClick={() => setReporting((on) => !on)}>举报</button>
          {reporting && (
            <div className="flex w-full flex-wrap gap-1">
              {["骚扰或辱骂", "广告刷屏", "冒充他人", "不当内容"].map((reason) => (
                <button key={reason} type="button" data-testid="popover-report-reason" className="pixel-button !min-h-6 !px-2 text-[11px]"
                  disabled={busy} onClick={() => void report(reason)}>{reason}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <p className="m-0 text-xs text-muted" role="status">
        {note ?? (distance === null ? "" : tooFar > 0 && !friend ? `再走近 ${tooFar} 格才能搭话（${radius} 格内）` : `距离 ${distance.toFixed(1)} 格`)}
      </p>
    </div>
  );
}
