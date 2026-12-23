import type { SettingsDraft } from "./SettingsDraft"

/** 问卷填到一半的样子。 */
export type SettingsAnswers = {
  mode: "quick" | "full"
  draft: SettingsDraft
  accepted: boolean
}
