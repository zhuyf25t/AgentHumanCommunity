import { type AgentSettings } from '../../../apis/agent/objects/settings/AgentSettings'

export type SettingsDraft = Omit<AgentSettings, "greets" | "circles"> & {
  greets: number
  circles: number
}
