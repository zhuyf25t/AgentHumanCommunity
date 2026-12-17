import type { CardFace } from "../../../apis/profile/objects/CardFace"
import type { CardPatch } from "../../../apis/profile/objects/CardPatch"

type Diff = {
  field: keyof CardPatch
  label: string
  before: string
  current: string
  after: string
  conflict: boolean
}

const labels = { displayName: "显示名", bio: "一句话简介", tags: "公开标签", about: "更多自我介绍" } satisfies Record<keyof CardPatch, string>

export function proposalDiff(current: CardFace, patch: CardPatch): readonly Diff[] {
  const rows: Diff[] = []
  const fields: readonly (keyof CardPatch)[] = ["displayName", "bio", "tags", "about"]
  for (const field of fields) {
    if (field === "tags") {
      if (!patch.tags) continue
      const { before, after } = patch.tags
      const conflict = current.tags.length !== before.length ||
        before.some((tag, i) => tag !== current.tags[i])
      rows.push({
        field, label: labels[field], conflict, before: before.join("、") || "（空）",
        current: current.tags.join("、") || "（空）", after: after.join("、") || "（空）"
      })
    } else {
      const change = patch[field]
      if (!change) continue
      rows.push({
        field, label: labels[field], conflict: current[field] !== change.before,
        before: change.before || "（空）", current: current[field] || "（空）", after: change.after || "（空）"
      })
    }
  }
  return rows
}
