import type { CardFace } from "../../../apis/profile/objects/CardFace"
import type { CardDraft } from "../objects/CardDraft"
import { cardDraft } from "./cardForm"

type Field = keyof CardDraft
type DraftEdit = { field: Field; label: string; mine: string; theirs: string; clash: boolean }

const labels = {
  displayName: "显示名", skinId: "像素形象", bio: "一句话简介", tags: "公开标签",
  college: "学院 / 专业", campusIdentity: "校园身份", about: "更多自我介绍"
} satisfies Record<Field, string>
const fields: readonly Field[] = ["displayName", "skinId", "bio", "tags", "college", "campusIdentity", "about"]

/** 用户动过的几项。clash 表示同一项在别处也改成了另外的内容。 */
export function draftEdits(draft: CardDraft, before: CardFace, latest: CardFace): readonly DraftEdit[] {
  const seed = cardDraft(before)
  const current = cardDraft(latest)
  return fields.filter(field => draft[field] !== seed[field]).map(field => ({
    field, label: labels[field], mine: draft[field], theirs: current[field],
    clash: current[field] !== seed[field] && current[field] !== draft[field]
  }))
}

/** 动过的项留用户写的，没动过的项跟随最新名片。 */
export function mergeDraft(draft: CardDraft, before: CardFace, latest: CardFace): CardDraft {
  const seed = cardDraft(before)
  const current = cardDraft(latest)
  return {
    displayName: draft.displayName !== seed.displayName ? draft.displayName : current.displayName,
    skinId: draft.skinId !== seed.skinId ? draft.skinId : current.skinId,
    bio: draft.bio !== seed.bio ? draft.bio : current.bio,
    tags: draft.tags !== seed.tags ? draft.tags : current.tags,
    college: draft.college !== seed.college ? draft.college : current.college,
    campusIdentity: draft.campusIdentity !== seed.campusIdentity ? draft.campusIdentity : current.campusIdentity,
    about: draft.about !== seed.about ? draft.about : current.about
  }
}
