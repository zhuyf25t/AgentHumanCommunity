export type PromptState = {
  arrived: ReadonlyMap<string, number>
  head: { key: string; since: number } | null
  snoozed: ReadonlySet<string>
}
