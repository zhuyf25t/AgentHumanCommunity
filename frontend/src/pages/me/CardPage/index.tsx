// 我的名片（M5.2 重做）：左边编辑，右边实时预览「别人点你时看到的名片」；形象直接用像素小人挑选。
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CardFaceSchema, PlayerCardSchema, type PlayerCard, type Sprite } from "@/infrastructure/contract";
import { getJson, sendJson } from "@/infrastructure/httpClient";
import { HubLayout, HubPage } from "@/pages/hub/HubLayout";
import { useLoadSession } from "@/pages/world/WorldPage/hooks/useLoadSession";
import type { CommandState, Failure } from "@/shared/commandState";
import { SpriteFace } from "@/shared/SpriteFace";
import { setCards } from "@/shared/stores/cardStore";
import { useSession } from "@/shared/stores/sessionStore";
import { ABOUT_MAX, checkCard, parseTags, readCampus, spriteLabels, type CardErrors, type CardFields } from "../functions/cardForm";
import { CAMPUS_TITLES, GRADES, campusTitleLabels, campusTitleMarks, gradeLabels } from "@/shared/campus";
import { AboutBlock, CampusLine, TitleBadge } from "@/shared/CampusBadges";
import { CardProposals } from "./CardProposals";

const SPRITES = Object.keys(spriteLabels) as Sprite[];
const field = "block w-full rounded-[10px] border border-line bg-ground px-3 py-2 text-sm text-text placeholder:text-muted/70 focus:border-mp-new/60 focus:outline-none aria-[invalid=true]:border-danger";
const label = "mb-1.5 flex items-baseline gap-2 text-sm font-bold";

function errorMessage(failure: Failure) {
  if (failure.kind === "command") {
    if (failure.error.kind === "Invalid") return "请检查填写的内容";
    if (failure.error.kind === "Unauthenticated") return "登录已失效，请重新登录";
  }
  return "网络或服务器异常，请稍后再试";
}

function CardError({ failure }: { failure: Failure }) {
  return <p className="m-0 text-sm text-danger" role="alert" data-testid="card-error">
    {errorMessage(failure)}
    {failure.kind === "command" && failure.error.kind === "Unauthenticated" && <> · <Link to="/login" className="underline">登录</Link></>}
  </p>;
}

function FieldError({ errors, field: name }: { errors: CardErrors; field: keyof CardErrors }) {
  if (!errors[name]) return null;
  const id = `card-field-error-${name}`;
  return <p className="m-0 mt-1 text-xs text-danger" id={id} data-testid={id} role="alert">{errors[name]}</p>;
}

/** 预览：与世界里的名片气泡同一个样子。 */
function CardPreview({ handle, face }: { handle: string; face: CardFields }) {
  return (
    <aside aria-label="名片预览" className="grid content-start gap-2">
      <h2 className="m-0 text-xs font-medium tracking-wide text-muted">别人点你时看到的名片</h2>
      <div className="grid gap-3 rounded-[14px] border border-line bg-panel-solid p-4 shadow-[0_10px_40px_rgb(0_0_0/0.35)]">
        <header className="flex items-center gap-3">
          <SpriteFace sprite={face.sprite} className="h-16 w-16 rounded-[12px]" />
          <div className="grid min-w-0 gap-0.5">
            <h3 className="m-0 truncate text-lg font-bold">{face.displayName.trim() || "（未填写）"}</h3>
            <p className="m-0 text-xs text-muted">@{handle} · {spriteLabels[face.sprite]}</p>
            <CampusLine face={face} />
          </div>
        </header>
        <TitleBadge face={face} />
        <p className="m-0 text-sm text-muted [overflow-wrap:anywhere]">{face.bio.trim() || "还没有简介。"}</p>
        <AboutBlock about={face.about?.trim()} open />
        {face.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {face.tags.map((tag) => <span key={tag} className="rounded-[6px] bg-raise px-1.5 text-xs text-muted">{tag}</span>)}
          </div>
        )}
      </div>
      <p className="m-0 text-xs text-muted">登录的玩家可以在用户列表里看到它；走近你时点你的角色也会看到。</p>
    </aside>
  );
}

function CardEditor({ card }: { card: PlayerCard }) {
  const [saved, setSaved] = useState<CommandState<PlayerCard>>({ kind: "idle" });
  const [errors, setErrors] = useState<CardErrors>({});
  const pending = useRef(false);
  const face = card.face;
  const [preview, setPreview] = useState<CardFields>(face);

  function edited(event: FormEvent<HTMLFormElement>) {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (target.name === "displayName" || target.name === "bio" || target.name === "tags" || target.name === "college" || target.name === "about") {
      if (errors[target.name]) setErrors((previous) => ({ ...previous, [target.name]: undefined }));
    }
    if (saved.kind === "succeeded" || saved.kind === "failed") setSaved({ kind: "idle" });
    const values = new FormData(event.currentTarget);
    setPreview({
      displayName: String(values.get("displayName") ?? ""), sprite: (values.get("sprite") as Sprite | null) ?? face.sprite,
      bio: String(values.get("bio") ?? ""), tags: parseTags(String(values.get("tags") ?? "")),
      ...readCampus(values), about: String(values.get("about") ?? ""),
    });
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
      ...readCampus(values),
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
      const element = form.elements.namedItem(first);
      if (element instanceof HTMLElement) element.focus();
      return;
    }
    pending.current = true;
    setSaved({ kind: "submitting" });
    const result = await sendJson("PUT", "/api/v1/profile/card", parsed.data, PlayerCardSchema);
    pending.current = false;
    setSaved(result);
    // 同步名片缓存：侧栏、HUD、聊天里的名字和形象立刻更新，不用刷新页面（065 r1）。
    if (result.kind === "succeeded") setCards((prev) => new Map(prev).set(result.result.accountId, { kind: "known", card: result.result }));
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <form className="pixel-panel !bg-panel-solid p-5" noValidate onSubmit={save} onChange={edited}>
        <fieldset disabled={saved.kind === "submitting"} className="m-0 grid min-w-0 gap-5 border-0 p-0">
          <div>
            <label className={label} htmlFor="card-display-name">显示名 <small className="font-normal text-muted">1–16 字</small></label>
            <input className={field} id="card-display-name" data-testid="card-display-name" name="displayName"
              defaultValue={face.displayName} aria-invalid={Boolean(errors.displayName)}
              aria-describedby={errors.displayName ? "card-field-error-displayName" : undefined} />
            <FieldError field="displayName" errors={errors} />
          </div>
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={label}>像素形象 <small className="font-normal text-muted">世界里你就长这样</small></legend>
            <div className="grid grid-cols-4 gap-2 max-sm:grid-cols-2">
              {SPRITES.map((sprite) => (
                <label key={sprite}
                  className="relative grid cursor-pointer justify-items-center gap-1 rounded-[12px] border border-line bg-raise px-2 pb-2 pt-3 text-xs text-muted hover:border-[rgb(214_232_245/0.28)] has-[:checked]:border-human/70 has-[:checked]:bg-human/10 has-[:checked]:text-text">
                  <input type="radio" data-testid={`card-sprite-${sprite}`} name="sprite" value={sprite} defaultChecked={face.sprite === sprite}
                    className="absolute left-2 top-2 h-3.5 w-3.5 accent-[var(--color-human)]" />
                  <SpriteFace sprite={sprite} className="h-12 w-12 rounded-[8px] !bg-transparent" />
                  {spriteLabels[sprite]}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label className={label} htmlFor="card-bio">一句话简介 <small className="font-normal text-muted">最多 140 字</small></label>
            <textarea className={`${field} resize-y`} id="card-bio" data-testid="card-bio" name="bio" rows={2}
              placeholder="比如：周末在大礼堂附近画速写" defaultValue={face.bio} aria-invalid={Boolean(errors.bio)}
              aria-describedby={errors.bio ? "card-field-error-bio" : undefined} />
            <FieldError field="bio" errors={errors} />
          </div>
          <div>
            <label className={label} htmlFor="card-tags">公开标签 <small className="font-normal text-muted">最多 8 个</small></label>
            <input className={field} id="card-tags" data-testid="card-tags" name="tags" defaultValue={face.tags.join(", ")}
              placeholder="园艺, 散步" aria-invalid={Boolean(errors.tags)}
              aria-describedby={errors.tags ? "card-tags-help card-field-error-tags" : "card-tags-help"} />
            <p className="m-0 mt-1 text-xs text-muted" id="card-tags-help">用逗号或空格分隔，每个标签最多 12 字。</p>
            <FieldError field="tags" errors={errors} />
          </div>
          <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
            <legend className={label}>校园身份 <small className="font-normal text-muted">都可以不填；不填就不显示</small></legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="card-title">校园称号</label>
                <select className={field} id="card-title" data-testid="card-title" name="title" defaultValue={face.title ?? ""}>
                  <option value="">不显示</option>
                  {CAMPUS_TITLES.map((title) => <option key={title} value={title}>{campusTitleMarks[title]} {campusTitleLabels[title]}</option>)}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="card-grade">年级 / 身份</label>
                <select className={field} id="card-grade" data-testid="card-grade" name="grade" defaultValue={face.grade ?? ""}>
                  <option value="">不显示</option>
                  {GRADES.map((grade) => <option key={grade} value={grade}>{gradeLabels[grade]}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className={label} htmlFor="card-college">学院 / 专业 <small className="font-normal text-muted">最多 20 字</small></label>
              <input className={field} id="card-college" data-testid="card-college" name="college" defaultValue={face.college ?? ""}
                placeholder="比如：建筑学院 · 城乡规划" aria-invalid={Boolean(errors.college)}
                aria-describedby={errors.college ? "card-field-error-college" : undefined} />
              <FieldError field="college" errors={errors} />
            </div>
            <div>
              <label className={label} htmlFor="card-about">更多自我介绍 <small className="font-normal text-muted">
                最多 {ABOUT_MAX} 字 · {Array.from(preview.about ?? "").length}/{ABOUT_MAX}</small></label>
              <textarea className={`${field} resize-y`} id="card-about" data-testid="card-about" name="about" rows={4}
                placeholder={"想让别人（和别人的 Agent）知道的事：\n在忙什么、想认识什么样的人、找搭子做什么……"}
                defaultValue={face.about ?? ""} aria-invalid={Boolean(errors.about)}
                aria-describedby={errors.about ? "card-field-error-about" : undefined} />
              <FieldError field="about" errors={errors} />
              <p className="m-0 mt-1 text-xs text-muted">走近你的人点开名片能看到；对方的 Agent 也会读到，用来找话题。</p>
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <button type="submit" data-testid="card-save" className="pixel-button !min-h-10 !bg-human !px-5 !font-bold !text-[#1d1206]">
              {saved.kind === "submitting" ? "保存中…" : "保存名片"}
            </button>
            {saved.kind === "succeeded" && <span role="status" data-testid="card-saved" className="text-sm text-forming">✓ 名片已保存</span>}
            {saved.kind === "failed" && <CardError failure={saved.failure} />}
          </div>
        </fieldset>
      </form>
      <CardPreview handle={card.handle} face={preview} />
    </div>
  );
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
  // 同意 Agent 的建议后重新读取名片；编辑器按名片内容重建，表单显示新值。
  if (load.kind === "succeeded") return <>
    <CardProposals current={load.result.face} onApplied={() => setAttempt(attempt + 1)} />
    <CardEditor key={JSON.stringify(load.result.face)} card={load.result} />
  </>;
  if (load.kind === "failed") return <div className="pixel-panel flex flex-wrap items-center gap-3 p-4">
    <CardError failure={load.failure} />
    <button type="button" className="pixel-button" onClick={() => { setLoad({ kind: "submitting" }); setAttempt(attempt + 1); }}>重新加载</button>
  </div>;
  return <p className="m-0 text-sm text-muted" role="status">正在读取名片…</p>;
}

export default function CardPage() {
  useLoadSession();
  const session = useSession();
  const initial = useRef(session);
  return (
    <HubLayout active="card" title="我的名片">
      <HubPage title="我的名片" subtitle="你在世界里的样子和自我介绍。"
        aside={session.kind === "signedIn" ? <span className="text-sm text-muted">@{session.actor.account.handle}</span> : undefined}>
        {session.kind === "signedIn" && <AccountCard key={session.actor.account.id} id={session.actor.account.id} />}
        {session.kind === "anonymous" && (
          <p className="pixel-panel m-0 p-4 text-sm" data-testid="need-login">请先登录 <Link to="/login" className="font-bold underline">登录</Link></p>
        )}
        {session.kind === "unknown" && <p className="m-0 text-sm text-muted" role="status">
          {session === initial.current ? "正在确认登录状态…" : "网络或服务器异常，请稍后再试。"}
        </p>}
      </HubPage>
    </HubLayout>
  );
}
