// 「邀请朋友」（M5.1，D-065；M6 加公网）：显示发给朋友的地址，一键复制。局域网包显示局域网地址，公网部署显示 https 地址；本机开发不显示。
import { useEffect, useRef, useState } from "react";
import { getJson } from "@/infrastructure/httpClient";
import { PixelIcon } from "@/ui/PixelIcon";
import { inviteUrls, isPublicInvite, LanInfoSchema } from "./lan";

function useInviteUrls(): string[] {
  const [reported, setReported] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void getJson("/api/v1/lan/info", LanInfoSchema).then((result) => {
      if (alive && result.kind === "succeeded") setReported(result.result.urls);
    });
    return () => { alive = false; };
  }, []);
  return inviteUrls(reported, window.location.origin);
}

function UrlRow({ url }: { url: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);   // 开服的人用 localhost 打开，属于安全上下文
      setState("copied");
    } catch {
      input.current?.select();                    // 用局域网 http 地址打开时浏览器不给剪贴板权限：选中让人手动复制
      setState(document.execCommand?.("copy") ? "copied" : "manual");
    }
    window.setTimeout(() => setState("idle"), 2000);
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
      <input ref={input} readOnly value={url} data-testid="invite-url" onFocus={(e) => e.currentTarget.select()}
        className="min-w-0 rounded-[7px] border border-line bg-ground px-2 py-1 font-[family-name:var(--font-hud)] text-xs" />
      <button type="button" data-testid="invite-copy" className="pixel-button" onClick={() => void copy()}>
        {state === "copied" ? "已复制" : state === "manual" ? "按 Ctrl+C" : "复制"}
      </button>
    </div>
  );
}

/** placement：world 放在 HUD 卡片里（向下展开），home 放在左侧导航底部（向上展开）。 */
export function InviteFriend({ placement }: { placement: "world" | "home" }) {
  const urls = useInviteUrls();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    addEventListener("mousedown", onDown);
    addEventListener("keydown", onKey);
    return () => { removeEventListener("mousedown", onDown); removeEventListener("keydown", onKey); };
  }, [open]);
  if (urls.length === 0) return null;
  const home = placement === "home";
  const online = isPublicInvite(urls);
  return (
    <div ref={box} className="relative">
      <button type="button" data-testid="invite-friend" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className={home
          ? "flex h-9 w-full shrink-0 items-center gap-2.5 rounded-[9px] px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text aria-expanded:bg-raise aria-expanded:text-text max-md:h-8 max-md:w-auto max-md:gap-1.5 max-md:px-2 max-md:text-xs"
          : "flex items-center gap-1 rounded-[6px] px-1.5 py-1 text-human hover:bg-raise"}>
        <PixelIcon name="invite" className={home ? "h-3.5 w-3.5" : "h-3 w-3"} />邀请朋友
      </button>
      {open && (
        <div role="dialog" aria-label="邀请朋友" data-testid="invite-panel"
          className={`absolute z-40 grid w-[280px] gap-2 rounded-[12px] border border-line bg-panel-solid p-3 text-xs shadow-[0_10px_40px_rgb(0_0_0/0.5)] ${home ? "bottom-full left-0 mb-2 max-md:fixed max-md:inset-x-3 max-md:bottom-auto max-md:top-24 max-md:mb-0 max-md:w-auto" : "left-0 top-full mt-2"}`}>
          <b className="text-sm text-text">{online ? "把这个地址发给朋友" : "把这个地址发给同一 Wi-Fi 的朋友"}</b>
          {urls.map((url) => <UrlRow key={url} url={url} />)}
          <p className="m-0 text-muted">{online
            ? "朋友在任何网络下（手机流量也可以）用浏览器打开、注册一个账号，就能和你进入同一个世界。"
            : "朋友用浏览器打开、注册一个账号，就能和你进入同一个世界。打不开时，看看开服电脑的防火墙是否允许了「专用网络」。"}</p>
        </div>
      )}
    </div>
  );
}
