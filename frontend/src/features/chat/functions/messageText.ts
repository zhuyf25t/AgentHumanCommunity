import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { RiskFlag } from '../../../apis/chat/objects/messages/RiskFlag'
import { MessageBodySchema, type MessageBody } from '../../../apis/chat/objects/messages/MessageBody'
import type { AccountId } from '../../../apis/identity/objects/AccountId'

export function authorLabel(author: Message['author']): '人类' | 'Agent' | '系统' {
  return author.kind === 'System' ? '系统' : author.via === 'Human' ? '人类' : 'Agent'
}
const notes: Record<RiskFlag, string> = {
  ContainsUrl: '含链接', CredentialLike: '疑似凭证', InstructionLike: '疑似指令', CodeLike: '含代码'
}
export function riskNotes(flags: readonly RiskFlag[]): readonly string[] {
  return flags.map(flag => notes[flag])
}

export function joinMixed(parts: readonly string[]): string {
  return parts.reduce((result, part) => {
    const space = /[\p{Script=Han}]$/u.test(result) && /^[a-z0-9_]/i.test(part)
      || /[a-z0-9_]$/i.test(result) && /^[\p{Script=Han}]/u.test(part)
    return result + (space ? ' ' : '') + part
  }, '')
}

export function systemText(body: string, label: (handle: string) => string | null): string {
  const pair = /^([a-z0-9_]+) (?:与|和) ([a-z0-9_]+) (成为了?(?:临时|永久)?好友[。！]?)$/.exec(body)
  if (pair?.[1] && pair[2] && pair[3]) {
    const first = label(pair[1]) ?? pair[1]
    const second = label(pair[2]) ?? pair[2]
    return joinMixed(second === '你' ? [second, '和', first, pair[3]] : [first, '和', second, pair[3]])
  }
  const single = /^(@?)([a-z0-9_]+) ((?:画了一个圈|创建了圈子|加入了圈|离开了圈|把圈改名为|将圈名改为).*)$/.exec(body)
  if (!single?.[2] || !single[3]) return body
  return joinMixed([label(single[2]) ?? (single[1] ?? '') + single[2], single[3]])
}

export function thinkingSince(
  messages: readonly Message[], me: AccountId, peer: AccountId | null,
  controller: 'Human' | 'Agent' | null
): number | null {
  const last = messages.at(-1)
  if (!peer || last?.author.kind !== 'Player' || last.author.id !== me) return null
  if (controller === null) {
    for (let i = messages.length - 2; i >= 0; i--) {
      const author = messages[i]?.author
      if (author?.kind === 'Player' && author.id === peer) {
        controller = author.via
        break
      }
    }
  }
  return controller === 'Agent' ? Date.parse(last.sentAt) : null
}

const MESSAGE_MAX = 500

// 与 JVM String.trim 的 U+0020 上界保持一致，/u 保留完整的代理对。
function cleanDraft(raw: string): string {
  return raw.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2060-\u2064\ud800-\udfff\ufeff]/gu, '')
    .replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')
}

export function parseDraft(raw: string): MessageBody | null {
  const result = MessageBodySchema.safeParse(cleanDraft(raw))
  return result.success ? result.data : null
}

/** 快写满时说还剩多少，写超了说要减多少。平时不出声。 */
export function draftRoom(raw: string): { over: boolean; text: string } | null {
  const left = MESSAGE_MAX - Array.from(cleanDraft(raw)).length
  if (left > 50) return null
  return left < 0 ? { over: true, text: `超出 ${-left} 字，一条最多 ${MESSAGE_MAX} 字。可以分两条发。` } : { over: false, text: `还能写 ${left} 字` }
}
