// 用户列表（M5.2 重做）：并入统一框架；每张名片用真正的像素形象，自己那张标出来。
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { spriteLabels } from "@/pages/me/functions/cardForm";
import { HubLayout, HubPage } from "@/pages/hub/HubLayout";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { SpriteFace } from "@/shared/SpriteFace";
import { AboutBlock, CampusLine, TitleBadge } from "@/shared/CampusBadges";
import { useSession } from "@/shared/stores/sessionStore";
import { useSocial } from "@/shared/stores/socialStore";
import { setDockView } from "@/shared/stores/dockViewStore";
import { useSocialSync } from "@/pages/world/WorldPage/hooks/useSocialSync";
import { useDirectory } from "./hooks/useDirectory";
import { friendConversation, relationText, relationTo, type RelationTag } from "./functions/relation";
import { PixelIcon } from "@/ui/PixelIcon";
import { SEARCH_MAX, searchTerm } from "./functions/search";

const relationTone: Readonly<Record<RelationTag["kind"], string>> = {
  permanent: "bg-mp-new/15 text-mp-new",
  temporary: "bg-human/15 text-human",
  incoming: "bg-hp/15 text-hp",
  outgoing: "bg-raise text-muted",
  blocked: "bg-raise text-muted line-through",
};

function RelationChip({ tag }: { tag: RelationTag | null }) {
  if (!tag) return null;
  const chip = <span data-testid="directory-relation" data-kind={tag.kind}
    className={`shrink-0 rounded-full px-2 text-[11px] leading-5 ${relationTone[tag.kind]}`}>{relationText[tag.kind]}</span>;
  // 待我处理：点一下去主页的「请求」分区。
  return tag.kind === "incoming"
    ? <Link to="/home" onClick={() => setDockView("requests")} className="shrink-0 no-underline">{chip}</Link>
    : chip;
}

function PlayerList({ me }: { me: string }) {
  const [raw, setRaw] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setTyped(raw), 300);
    return () => window.clearTimeout(timer);
  }, [raw]);
  const term = searchTerm(typed);
  const { page, loading, failed, next, first, retry } = useDirectory(term.kind === "ok" ? term.q : undefined);
  const { relations } = useSocial();

  return (
    <>
      <label className="flex items-center gap-2 rounded-[12px] border border-line bg-panel-solid px-3 py-2 focus-within:border-mp-new">
        <span aria-hidden="true" className="text-muted">🔍</span>
        <input data-testid="directory-search" type="search" value={raw} onChange={event => setRaw(event.target.value)}
          placeholder="搜名字、@handle、学院或标签" aria-label="搜索用户"
          className="min-w-0 flex-1 bg-transparent text-sm text-text !outline-none placeholder:text-muted" />
      </label>
      {term.kind === "tooLong" && <p role="alert" className="m-0 text-xs text-danger">搜索词最多 {SEARCH_MAX} 个字。</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <p aria-live="polite" className="m-0 text-sm text-muted">
          {page && (page.q ? `「${page.q}」· ` : "") + `第 ${page.number} 页 · 本页 ${page.data.cards.length} 位玩家`}
          {loading && (page ? " · 加载中…" : "正在加载名片…")}
        </p>
        <nav aria-label="用户列表分页" className="flex gap-2">
          <button className="pixel-button" type="button" data-testid="directory-first"
            disabled={loading || !page || page.number === 1} onClick={first}>回到第一页</button>
          <button className="pixel-button" type="button" data-testid="directory-next"
            disabled={loading || !page?.data.next} onClick={next}>下一页 →</button>
        </nav>
      </div>
      {failed && (
        <div className="pixel-panel flex items-center gap-3 p-4 text-sm" role="alert">
          <span>名片加载失败，请稍后再试。</span>
          <button className="pixel-button" type="button" onClick={retry}>重试</button>
        </div>
      )}
      {page?.data.cards.length === 0 && (
        <p data-testid="directory-empty" className="pixel-panel m-0 p-4 text-sm text-muted">
          {page.q ? `没有找到和「${page.q}」相关的人。换个关键词试试，比如学院或兴趣标签。` : "这一页还没有玩家名片。"}
        </p>
      )}
      {page && page.data.cards.length > 0 && (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(250px,100%),1fr))] gap-3 p-0" aria-label="玩家名片" aria-busy={loading}>
          {page.data.cards.map(({ accountId, handle, face }) => {
            const self = accountId === me;
            const conversation = self ? null : friendConversation(relations, accountId);
            return (
              <li key={accountId} data-testid="directory-card"
                className={`grid min-w-0 content-start gap-2.5 rounded-[14px] border bg-panel-solid p-4 [overflow-wrap:anywhere] ${self ? "border-human/50" : "border-line"}`}>
                <div className="flex items-center gap-3">
                  <SpriteFace sprite={face.sprite} className="h-12 w-12 rounded-[10px]" />
                  <div className="min-w-0 flex-1">
                    <h2 className="m-0 truncate text-base font-bold">{face.displayName}</h2>
                    <p className="directory-handle m-0 truncate text-xs text-muted">@{handle}</p>
                  </div>
                  {self
                    ? <span className="shrink-0 rounded-full bg-human/15 px-2 text-[11px] leading-5 text-human">这是你</span>
                    : <RelationChip tag={relationTo(relations, accountId)} />}
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <TitleBadge face={face} />
                  <span className="text-xs text-muted">{spriteLabels[face.sprite]}</span>
                </div>
                <CampusLine face={face} />
                {face.bio && <p className="m-0 text-sm">{face.bio}</p>}
                <AboutBlock about={face.about} />
                {face.tags.length > 0 && (
                  <ul className="m-0 flex list-none flex-wrap gap-1 p-0" aria-label="标签">
                    {face.tags.map((tag) => <li key={tag} className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tag}</li>)}
                  </ul>
                )}
                {conversation && (
                  // 好友不用回到世界走近再说：直接去主页打开和 TA 的私聊。
                  <Link to="/home" state={{ open: conversation }} data-testid="directory-chat"
                    aria-label={`和 ${face.displayName} 私聊`}
                    className="pixel-button mt-1 justify-self-start !min-h-8 !px-3 !text-xs">
                    <PixelIcon name="mail" />私聊
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export default function DirectoryPage() {
  const session = useSession();
  const initialSession = useRef(session);
  useLoadSession();
  // 名片上的关系标记与左侧导航的「请求」角标都要用到好友关系；直接打开本页时也要读一次。
  useSocialSync(session.kind === "signedIn" ? session.actor.account.id : null);

  return (
    <HubLayout active="people" title="用户列表">
      <HubPage title="用户列表" subtitle="所有公开了名片的玩家。在世界里走近他们，点角色就能搭话。" wide>
        {session.kind === "anonymous" && (
          <p className="pixel-panel m-0 p-4 text-sm" data-testid="need-login">
            请先登录 <Link to="/login" className="font-bold underline">登录</Link>
          </p>
        )}
        {session.kind === "unknown" && (
          <p className="m-0 text-sm text-muted" role="status">
            {session === initialSession.current ? "正在确认登录状态…" : (
              <>暂时无法确认登录状态。<Link to="/people" reloadDocument className="underline">重试</Link></>
            )}
          </p>
        )}
        {session.kind === "signedIn" && <PlayerList key={session.actor.account.id} me={session.actor.account.id} />}
      </HubPage>
    </HubLayout>
  );
}
