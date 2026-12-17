import { CardFaceSchema, type CardFace } from "../../../apis/profile/objects/CardFace"
import type { Skin } from "../../../apis/profile/objects/skins/Skin"
import type { SkinId } from "../../../apis/profile/objects/skins/SkinId"
import type { CardDraft } from "../objects/CardDraft"
import type { CardPreviewData } from "../objects/CardPreviewData"

export function cardDraft(face: CardFace): CardDraft {
  return {
    displayName: face.displayName,
    skinId: face.skinId,
    bio: face.bio,
    tags: face.tags.join(", "),
    college: face.college ?? "",
    campusIdentity: face.campusIdentity ?? "",
    about: face.about ?? ""
  }
}

function trim(text: string) {
  return text.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "")
}

export function parseTags(text: string): string[] {
  return text.split(/[,，\s]+/u).map(trim).filter(part => part !== "")
}

export function projectCard(draft: CardDraft, original: CardFace): CardPreviewData {
  const college = trim(draft.college)
  const about = trim(draft.about)
  const { skinId, campusIdentity } = draft
  return {
    displayName: trim(draft.displayName), skinId, bio: trim(draft.bio),
    tags: draft.tags === original.tags.join(", ") ? original.tags : parseTags(draft.tags),
    ...(college && { college }),
    ...(campusIdentity && { campusIdentity }),
    ...(about && { about })
  }
}

export function hasCardEdits(draft: CardDraft, original: CardFace): boolean {
  const seed = cardDraft(original)
  return draft.displayName !== seed.displayName || draft.skinId !== seed.skinId ||
    draft.bio !== seed.bio || draft.tags !== seed.tags || draft.college !== seed.college ||
    draft.campusIdentity !== seed.campusIdentity || draft.about !== seed.about
}

type Errors = Partial<Record<keyof CardDraft, string>>

export function validateCard(input: CardPreviewData, original: SkinId, skins: readonly Skin[]):
  | { kind: "valid"; face: CardFace }
  | { kind: "invalid"; errors: Errors } {
  const errors: Errors = {}
  const length = (s: string) => Array.from(s).length
  if (!input.displayName || length(input.displayName) > 16) errors.displayName = "显示名应为 1 至 16 字。"
  if (input.skinId !== original && !skins.some(s => s.id === input.skinId)) {
    errors.skinId = "暂时无法使用这个形象，请重新选择或恢复原形象。"
  }
  if (length(input.bio) > 140) errors.bio = "简介最多 140 字。"
  if (input.tags.length > 8) errors.tags = "最多可填 8 个标签。"
  else if (input.tags.some(t => !t || length(t) > 12)) errors.tags = "每个标签应为 1 至 12 字。"
  else if (new Set(input.tags).size !== input.tags.length) errors.tags = "标签不能重复。"
  if (input.college && length(input.college) > 20) errors.college = "学院最多 20 字。"
  if (input.about && length(input.about) > 500) errors.about = "自我介绍最多 500 字。"

  const parsed = CardFaceSchema.safeParse(input)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0]
      switch (field) {
        case "displayName": case "skinId": case "bio": case "tags":
        case "college": case "campusIdentity": case "about":
          errors[field] ??= "内容格式无效，请检查这个字段。"
          break
        default:
          errors.displayName ??= "名片格式有误，请检查填写的内容。"
      }
    }
  }
  return !parsed.success || Object.keys(errors).length
    ? { kind: "invalid", errors } : { kind: "valid", face: parsed.data }
}

export function sameFace(a: CardFace, b: CardFace): boolean {
  return a.displayName === b.displayName && a.bio === b.bio &&
    a.skinId === b.skinId && a.about === b.about &&
    a.college === b.college && a.campusIdentity === b.campusIdentity &&
    a.tags.length === b.tags.length && a.tags.every((tag, i) => tag === b.tags[i])
}
