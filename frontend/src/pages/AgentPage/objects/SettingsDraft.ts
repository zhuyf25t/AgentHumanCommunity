import { type AgentSettings } from '@/objects/agent/AgentSettings'

export type SettingsDraft = Omit<AgentSettings, "greets" | "circles"> & {
  greets: number
  circles: number
}
