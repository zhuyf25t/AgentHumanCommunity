export type SpeechBubble = Readonly<{
  lines: readonly string[]
  viaAgent: boolean
  at: number
  durationMs: number
}>
