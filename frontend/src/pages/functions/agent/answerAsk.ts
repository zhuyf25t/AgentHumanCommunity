import { AskAnswerRequestSchema, type AskAnswerRequest } from '@/objects/agent/apiTypes/AskAnswerRequest'
import { ChoiceIndexSchema } from '@/objects/agent/apiTypes/ChoiceIndex'
import { type OwnerAsk } from '@/objects/agent/OwnerAsk'

export function selectAnswer(ask: OwnerAsk, raw: number, nowMs: number): AskAnswerRequest | null {
  if (!Number.isFinite(nowMs) || nowMs >= Date.parse(ask.expiresAt)) return null
  const choice = ChoiceIndexSchema.safeParse(raw)
  if (!choice.success || choice.data >= ask.options.length) return null
  return AskAnswerRequestSchema.parse({ask: ask.id, choice: choice.data})
}
