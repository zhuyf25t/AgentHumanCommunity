import type { CardFace, GreetRate, MessageBody, ZoneId } from '../agent-skill/generated/contracts.js'

export type NpcRole = Readonly<{
  face: CardFace
  brief: string
  zoneId: ZoneId
  allowPortals: boolean
  motion: 'Idle' | 'Wander' | 'SeekCrowd'
  greets: GreetRate
  accept: readonly 'Acquaint'[]
  replyIn: readonly ('Dm' | 'InCircle')[]
  maxChars: number
  reply: MessageBody
}>
