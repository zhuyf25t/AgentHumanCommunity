import { type AgentSettings } from '../../../apis/agent/objects/settings/AgentSettings'

type ChoiceKey = Exclude<keyof AgentSettings, "circles" | "greets">
export type AgentQuestion =
  | { kind: "range", key: "circles", unit: "次" }
  | { kind: "range", key: "greets", unit: "人" }
  | { [K in ChoiceKey]: {
      kind: "pick", key: K, title: string,
      options: ReadonlyArray<{ value: AgentSettings[K], label: string }>
    } }[ChoiceKey]
