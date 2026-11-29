import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CardFaceSchema, PlayerCardSchema, type PlayerCard, type Sprite } from "@/infrastructure/contract";
import { getJson, sendJson } from "@/infrastructure/httpClient";
import type { CommandState, Failure } from "@/shared/commandState";
import { useSession } from "@/shared/stores/sessionStore";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import { checkCard, parseTags, spriteLabels, type CardErrors } from "../functions/cardForm";
import { spriteColors } from "./spriteColors";
import "./card.css";

function errorMessage(failure: Failure) {
  if (failure.kind === "command") {
    if (failure.error.kind === "Invalid") return "请检查填写的内容";
    if (failure.error.kind === "Unauthenticated") return "登录已失效，请重新登录";
  }
  return "网络或服务器异常，请稍后再试";
}

function CardError({ failure }: { failure: Failure }) {
  return <p className="card-problem" role="alert" data-testid="card-error">
    {errorMessage(failure)}
    {failure.kind === "command" && failure.error.kind === "Unauthenticated" && <> · <Link to="/login">登录</Link></>}
  </p>;
}

function FieldError({ errors, field }: { errors: CardErrors; field: keyof CardErrors }) {
  if (!errors[field]) return null;
  const id = `card-field-error-${field}`;
  return <p className="card-problem" id={id} data-testid={id} role="alert">{errors[field]}</p>;
}

function CardEditor({ card }: { card: PlayerCard }) {
  const [saved, setSaved] = useState<CommandState<PlayerCard>>({ kind: "idle" });
  const [errors, setErrors] = useState<CardErrors>({});
  const pending = useRef(false);
  const face = card.face;

  function edited(event: FormEvent<HTMLFormElement>) {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (target.name === "displayName" || target.name === "bio" || target.name === "tags") {
      if (errors[target.name]) setErrors((previous) => ({ ...previous, [target.name]: undefined }));
    }
    if (saved.kind === "succeeded" || saved.kind === "failed") setSaved({ kind: "idle" });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const tagsText = String(values.get("tags") ?? "");
    const parsed = CardFaceSchema.safeParse({
      displayName: values.get("displayName"), sprite: values.get("sprite"), bio: values.get("bio"),
      tags: tagsText === face.tags.join(", ") ? face.tags : parseTags(tagsText),
    });
    if (!parsed.success) {
      setSaved({ kind: "failed", failure: { kind: "command", error: { kind: "Invalid", field: "body", reason: "格式不符" } } });
      return;
    }
    const found = checkCard(parsed.data);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      setSaved({ kind: "idle" });
      const field = form.elements.namedItem(first);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    pending.current = true;
    setSaved({ kind: "submitting" });
    const result = await sendJson("PUT", "/api/v1/profile/card", parsed.data, PlayerCardSchema);
    pending.current = false;
    setSaved(result);
  }

  return <form className="card-form" noValidate onSubmit={save} onChange={edited}>
    <fieldset disabled={saved.kind === "submitting"} className="card-fields">
      <div>
        <label className="card-label" htmlFor="card-display-name">显示名 <small>1–16 字</small></label>
        <input className="card-input" id="card-display-name" data-testid="card-display-name" name="displayName"
          defaultValue={face.displayName} aria-invalid={Boolean(errors.displayName)}
          aria-describedby={errors.displayName ? "card-field-error-displayName" : undefined} />
        <FieldError field="displayName" errors={errors} />
      </div>
      <fieldset>
        <legend className="card-label">像素形象</legend>
        <div className="card-sprites">
          {(Object.keys(spriteColors) as Sprite[]).map((sprite) => (
            <label key={sprite} className="card-sprite">
              <input type="radio" data-testid={`card-sprite-${sprite}`} name="sprite"
                value={sprite} defaultChecked={face.sprite === sprite} />
              <span className="card-swatch" aria-hidden="true" style={{ backgroundColor: spriteColors[sprite] }} />
              {spriteLabels[sprite]}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="card-label" htmlFor="card-bio">一句话简介 <small>最多 140 字</small></label>
        <textarea className="card-input" id="card-bio" data-testid="card-bio" name="bio" rows={2}
          defaultValue={face.bio} aria-invalid={Boolean(errors.bio)}
          aria-describedby={errors.bio ? "card-field-error-bio" : undefined} />
        <FieldError field="bio" errors={errors} />
      </div>
      <div>
        <label className="card-label" htmlFor="card-tags">公开标签 <small>最多 8 个</small></label>
        <input className="card-input" id="card-tags" data-testid="card-tags" name="tags" defaultValue={face.tags.join(", ")}
          aria-invalid={Boolean(errors.tags)} aria-describedby={errors.tags ? "card-tags-help card-field-error-tags" : "card-tags-help"} />
        <p className="card-hint" id="card-tags-help">用逗号或空格分隔，每个标签最多 12 字。</p>
        <FieldError field="tags" errors={errors} />
      </div>
      <div className="card-save-row">
        <button type="submit" data-testid="card-save" className="pixel-button card-save">
          {saved.kind === "submitting" ? "保存中…" : "保存名片"}
        </button>
        {saved.kind === "succeeded" && <span role="status" data-testid="card-saved">名片已保存</span>}
        {saved.kind === "failed" && <CardError failure={saved.failure} />}
      </div>
    </fieldset>
  </form>;
}

function AccountCard({ id }: { id: string }) {
  const [load, setLoad] = useState<CommandState<PlayerCard>>({ kind: "submitting" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void getJson(`/api/v1/profile/card/${encodeURIComponent(id)}`, PlayerCardSchema).then((result) => {
      if (current) setLoad(result);
    });
    return () => { current = false; };
  }, [id, attempt]);
  if (load.kind === "succeeded") return <CardEditor card={load.result} />;
  if (load.kind === "failed") return <div className="card-notice">
    <CardError failure={load.failure} />
    <button className="pixel-button" onClick={() => { setLoad({ kind: "submitting" }); setAttempt(attempt + 1); }}>重新加载</button>
  </div>;
  return <p className="card-notice" role="status">正在读取名片…</p>;
}

export default function CardPage() {
  useLoadSession();
  const session = useSession();
  const initial = useRef(session);
  return <main className="card-page">
    <div className="card-frame">
      <nav className="card-nav" aria-label="名片导航">
        <Link to="/">← 返回世界</Link>
        {session.kind === "signedIn" && <Link to="/people">用户列表 →</Link>}
      </nav>
      <section className="pixel-panel card-sheet" aria-labelledby="card-title">
        <header className="card-heading">
          <div>
            <h1 id="card-title">我的名片</h1>
            <p>登录玩家可以在用户列表中看到你的名片。</p>
          </div>
          {session.kind === "signedIn" && <span className="card-handle">@{session.actor.account.handle}</span>}
        </header>
        {session.kind === "signedIn" && <AccountCard key={session.actor.account.id} id={session.actor.account.id} />}
        {session.kind === "anonymous" && <p className="card-notice" data-testid="need-login">请先登录 <Link to="/login">登录</Link></p>}
        {session.kind === "unknown" && <p className="card-notice" role="status">
          {session === initial.current ? "正在确认登录状态…" : "网络或服务器异常，请稍后再试。"}
        </p>}
      </section>
    </div>
  </main>;
}
