import { useRef } from "react";
import { Link } from "react-router";
import { spriteColors } from "@/pages/me/CardPage/spriteColors";
import { spriteLabels } from "@/pages/me/functions/cardForm";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { useSession } from "@/shared/stores/sessionStore";
import { useDirectory } from "./hooks/useDirectory";
import "./directory.css";

function PlayerList() {
  const { page, loading, failed, next, first, retry } = useDirectory();

  return (
    <>
      <div className="directory-controls">
        <p aria-live="polite">
          {page && `第 ${page.number} 页 · 本页 ${page.data.cards.length} 位玩家`}
          {loading && (page ? " · 加载中…" : "正在加载名片…")}
        </p>
        <nav aria-label="用户列表分页">
          <button className="pixel-button" type="button" data-testid="directory-first"
            disabled={loading || !page || page.number === 1} onClick={first}>回到第一页</button>
          <button className="pixel-button" type="button" data-testid="directory-next"
            disabled={loading || !page?.data.next} onClick={next}>下一页</button>
        </nav>
      </div>
      {failed && (
        <div className="directory-message pixel-panel" role="alert">
          <span>名片加载失败，请稍后再试。</span>
          <button className="pixel-button" type="button" onClick={retry}>重试</button>
        </div>
      )}
      {page?.data.cards.length === 0 && <p className="directory-message pixel-panel">这一页还没有玩家名片。</p>}
      {page && page.data.cards.length > 0 && (
        <ul className="directory-grid" aria-label="玩家名片" aria-busy={loading}>
          {page.data.cards.map(({ accountId, handle, face }) => (
            <li className="directory-card pixel-panel" key={accountId} data-testid="directory-card">
              <div className="directory-identity">
                <span className="directory-swatch" aria-hidden="true" style={{ backgroundColor: spriteColors[face.sprite] }} />
                <div>
                  <h2>{face.displayName}</h2>
                  <p className="directory-handle">@{handle}</p>
                </div>
              </div>
              <p className="directory-sprite">{spriteLabels[face.sprite]}</p>
              {face.bio && <p className="directory-bio">{face.bio}</p>}
              {face.tags.length > 0 && (
                <ul className="directory-tags" aria-label="标签">
                  {face.tags.map((tag) => <li key={tag}>{tag}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function DirectoryPage() {
  const session = useSession();
  const initialSession = useRef(session);
  useLoadSession();

  return (
    <main className="directory-page">
      <div className="directory-frame">
        <Link to="/" className="directory-back">← 返回世界</Link>
        <h1>用户列表</h1>
        {session.kind === "anonymous" && (
          <p className="directory-message pixel-panel" data-testid="need-login">
            请先登录 <Link to="/login">登录</Link>
          </p>
        )}
        {session.kind === "unknown" && (
          <p className="directory-message pixel-panel" role="status">
            {session === initialSession.current ? "正在确认登录状态…" : (
              <>暂时无法确认登录状态。<Link to="/people" reloadDocument>重试</Link></>
            )}
          </p>
        )}
        {session.kind === "signedIn" && <PlayerList key={session.actor.account.id} />}
      </div>
    </main>
  );
}
