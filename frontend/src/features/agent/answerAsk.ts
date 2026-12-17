import { AskAnswerRequestSchema, type AskAnswerRequest } from '../../apis/agent/objects/apiTypes/owner/AskAnswerRequest'
import { ChoiceIndexSchema } from '../../apis/agent/objects/apiTypes/owner/ChoiceIndex'
import { type OwnerAsk } from '../../apis/agent/objects/owner/OwnerAsk'

export function selectAnswer(ask: OwnerAsk, raw: number, nowMs: number): AskAnswerRequest | null {
  if (!Number.isFinite(nowMs) || nowMs >= Date.parse(ask.expiresAt)) return null
  const choice = ChoiceIndexSchema.safeParse(raw)
  if (!choice.success || choice.data >= ask.options.length) return null
  return AskAnswerRequestSchema.parse({ask: ask.id, choice: choice.data})
}
