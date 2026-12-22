import { useState, type FocusEvent, type FormEvent } from "react"
import type { CardFace } from "../../../apis/profile/objects/CardFace"
import { CampusIdentitySchema } from "../../../apis/profile/objects/fields/CampusIdentity"
import type { Skin } from "../../../apis/profile/objects/skins/Skin"
import { PixelButton } from "../../../components/ui/PixelButton"
import { campusIdentities, campusIdentityLabels } from "../../../features/profile/campus"
import type { Resource } from "../../../platform/async/Resource"
import { describeFailure } from "../../../platform/http/describeFailure"
import { hasCardEdits, validateCard } from "../functions/cardForm"
import type { CardDraft } from "../objects/CardDraft"
import type { CardPreviewData } from "../objects/CardPreviewData"
import type { CardWrite } from "../objects/CardWrite"
import { SkinPicker } from "./SkinPicker"

type Props = {
  original: CardFace
  conflicted: boolean
  skins: Resource<readonly Skin[]>
  reloadCard: () => void
  draft: CardDraft
  preview: CardPreviewData
  write: CardWrite
  change: (next: CardDraft) => void
  save: (face: CardFace) => Promise<void>
  discard: () => void
}

const field = "block w-full scroll-mb-24 rounded-control border-2 border-edge/30 bg-field px-3 py-2 text-sm text-text placeholder:text-muted/70 focus:border-edge focus:outline-none aria-invalid:border-danger"
const label = "mb-1.5 flex flex-wrap items-baseline gap-2 text-sm font-bold"
const hint = "text-xs font-normal text-muted"
const order: readonly (keyof CardDraft)[] = ["displayName", "skinId", "bio", "tags", "college", "campusIdentity", "about"]

export function CardEditor({ original, conflicted, skins, reloadCard, draft, preview, write, change, save, discard }: Props) {
  const [attempted, setAttempted] = useState(false)
  const busy = write.state.kind === "submitting"
  const dirty = hasCardEdits(draft, original)
  const checked = validateCard(preview, original.skinId, skins.kind === "ready" ? skins.data : [])
  const errors = checked.kind === "invalid" && attempted ? checked.errors : {}
  const failure = write.kind === "save" && write.state.kind === "failed" ? write.state.failure : null
  const invalidSkin = failure?.kind === "command" && failure.error.kind === "Invalid" && failure.error.field === "skinId"
  const unavailable = draft.skinId !== original.skinId && (checked.kind === "invalid" && !!checked.errors.skinId)

  function a11y(key: keyof CardDraft) {
    const help = key === "tags" ? "card-tags-help" : ""
    const id = "card-field-error-" + key
    return {
      "aria-invalid": !!errors[key],
      "aria-describedby": (errors[key] ? (help + " " + id).trim() : help) || undefined
    }
  }
  function error(key: keyof CardDraft) {
    const id = "card-field-error-" + key
    return errors[key] && <p id={id} data-testid={id} className="mt-1 text-xs text-danger" role="alert">{errors[key]}</p>
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || conflicted) return
    setAttempted(true)
    if (checked.kind === "invalid") {
      const first = order.find(key => checked.errors[key])
      if (first) event.currentTarget.querySelector<HTMLElement>('[data-field="' + first + '"]')?.focus()
      return
    }
    if (dirty) void save(checked.face)
  }

  // 露出一半的输入框聚焦时浏览器不会滚动，会被底部的保存栏压住。
  function reveal(event: FocusEvent<HTMLFormElement>) {
    if (event.target.matches("[data-field]")) event.target.scrollIntoView?.({ block: "nearest" })
  }

  return <form noValidate onSubmit={submit} onFocus={reveal} className="min-w-0 rounded-panel border-2 border-edge/70 bg-panel-solid p-4 shadow-pixel sm:p-5">
    <fieldset disabled={busy} className="grid min-w-0 gap-5">
      <div>
        <label className={label} htmlFor="card-display-name">显示名 <small className={hint}>1–16 字</small></label>
        <input id="card-display-name" name="displayName" data-testid="card-display-name" className={field}
          data-field="displayName" {...a11y("displayName")} value={draft.displayName}
          onChange={e => change({ ...draft, displayName: e.currentTarget.value })} />
        {error("displayName")}
      </div>
      <fieldset data-field="skinId" tabIndex={-1} {...a11y("skinId")} className="min-w-0">
        <legend className={label}>像素形象 <small className={hint}>世界里你就长这样</small></legend>
        <SkinPicker original={original.skinId} selected={draft.skinId} options={skins} disabled={busy}
          refresh={reloadCard} select={skinId => change({ ...draft, skinId })} />
        {error("skinId")}
      </fieldset>
      <div>
        <label className={label} htmlFor="card-bio">一句话简介 <small className={hint}>最多 140 字</small></label>
        <textarea id="card-bio" name="bio" data-testid="card-bio" className={field} rows={2}
          data-field="bio" {...a11y("bio")} value={draft.bio} placeholder="比如，周末在大礼堂附近画速写"
          onChange={e => change({ ...draft, bio: e.currentTarget.value })} />
        {error("bio")}
      </div>
      <div>
        <label className={label} htmlFor="card-tags">公开标签 <small className={hint}>最多 8 个</small></label>
        <input id="card-tags" name="tags" data-testid="card-tags" className={field} placeholder="园艺, 散步"
          data-field="tags" {...a11y("tags")} value={draft.tags} onChange={e => change({ ...draft, tags: e.currentTarget.value })} />
        <p id="card-tags-help" className="mt-1 text-xs text-muted">用中英文逗号或空格分隔，每个标签最多 12 字。</p>
        {error("tags")}
      </div>
      <div>
        <label className={label} htmlFor="card-college">学院 / 专业 <small className={hint}>选填，最多 20 字</small></label>
        <input id="card-college" name="college" data-testid="card-college" className={field}
          data-field="college" {...a11y("college")} value={draft.college} placeholder="建筑学院 · 城乡规划"
          onChange={e => change({ ...draft, college: e.currentTarget.value })} />
        {error("college")}
      </div>
      <div>
        <label className={label} htmlFor="card-campus-identity">校园身份</label>
        <select id="card-campus-identity" data-field="campusIdentity" name="campusIdentity" className={field}
          {...a11y("campusIdentity")} value={draft.campusIdentity} onChange={e => {
            const value = e.currentTarget.value
            change({ ...draft, campusIdentity: value === "" ? "" : CampusIdentitySchema.parse(value) })
          }}>
          <option value="">不显示</option>
          {campusIdentities.map(id => <option key={id} value={id}>{campusIdentityLabels[id]}</option>)}
        </select>
        {error("campusIdentity")}
      </div>
      <div>
        <label className={label} htmlFor="card-about">更多自我介绍 <small className={hint}>
          选填 · {Array.from(preview.about ?? "").length}/500 字</small></label>
        <textarea id="card-about" name="about" data-testid="card-about" className={field} rows={4}
          data-field="about" {...a11y("about")} value={draft.about} placeholder="在忙什么、想认识什么样的人、想找人一起做什么……"
          onChange={e => change({ ...draft, about: e.currentTarget.value })} />
        {error("about")}
        <p className="mt-1 text-xs leading-relaxed text-muted">名片内容对登录玩家和他们的 Agent 公开，请保护个人隐私。</p>
      </div>
      {/* 有改动时按钮跟着屏幕底边走，不必滚到表单末尾才能保存。 */}
      <div className={"-mx-4 -mb-4 flex flex-wrap items-center gap-3 rounded-b-panel border-t border-line bg-panel-solid px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5 " +
        (dirty ? "sticky bottom-0 z-10" : "")}>
        <PixelButton type="submit" data-testid="card-save" disabled={busy || conflicted || unavailable || !dirty}
          tone="primary" className="min-h-10! px-5!">
          {write.kind === "save" && busy ? "保存中…" : "保存名片"}
        </PixelButton>
        {dirty && !conflicted && <PixelButton tone="quiet" data-testid="card-discard" className="min-h-10!" onClick={() => {
          if (window.confirm("放弃这次的修改？")) discard()
        }}>放弃修改</PixelButton>}
        {write.kind === "save" && write.state.kind === "succeeded" &&
          <span role="status" data-testid="card-saved" className="text-sm text-forming">✓ 名片已保存</span>}
        {failure && <span role="alert" data-testid="card-error" className="text-sm text-danger">
          {invalidSkin ? "目标形象已不可选，请重新选择。" : describeFailure(failure)}
        </span>}
      </div>
    </fieldset>
  </form>
}
