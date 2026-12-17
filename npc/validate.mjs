import { lstat, readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decode, parseJson } from '../agent-skill/validation.mjs'

/** @import { NpcRole } from './NpcRole.js' */
/** @import { NpcDecision } from './NpcDecision.js' */

/**
 * @param {unknown} value
 * @param {string[]} required
 * @param {string[]} [optional]
 * @returns {value is Record<string,unknown>}
 */
export function record(value, required, optional = []) {
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false
  return required.every(key => Object.hasOwn(value, key)) &&
    Reflect.ownKeys(value).every(key => typeof key === 'string' && (required.includes(key) || optional.includes(key)))
}

/** @template T @param {T} value @returns {T} */
export function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

/** @param {unknown} raw @returns {NpcDecision} */
export function decodeDecision(raw) {
  if (raw === null) return null
  if (!record(raw, ['index'], ['text']) || typeof raw.index !== 'number' ||
      !Number.isSafeInteger(raw.index) || raw.index < 0) throw new Error('无效的 NPC 决定')
  if (!Object.hasOwn(raw, 'text')) return { index: raw.index }
  if (typeof raw.text !== 'string') throw new Error('无效的 NPC 回复')
  return { index: raw.index, text: raw.text }
}

/**
 * Reject text that would change at the server before comparing a receipt to history.
 * @param {unknown} value
 * @param {number} max
 */
export function message(value, max) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() ||
      /[\p{Cc}\p{Cs}\u200b-\u200f\u2060-\u2064\ufeff]/u.test(value.replaceAll('\n', '')) ||
      Array.from(value).length > max) throw new Error('NPC 消息包含无效字符或长度超限')
  return decode('MessageBody', value)
}

/** @param {string} text @param {number} max */
export function replyText(text, max) {
  return message('【Agent NPC】' + message(text, max), max)
}

/** @param {unknown} input @returns {NpcRole} */
export function decodeRole(input) {
  if (!record(input, ['face', 'brief', 'zoneId', 'allowPortals', 'motion', 'greets',
    'accept', 'replyIn', 'maxChars', 'opening', 'reply'])) throw new Error('NPC 配置字段不完整或含多余字段')
  const { brief, allowPortals, motion, maxChars, accept, replyIn } = input
  if (typeof brief !== 'string' || !brief.trim() || /[\0\p{Cs}]/u.test(brief) ||
      typeof allowPortals !== 'boolean' ||
      (motion !== 'Idle' && motion !== 'Wander' && motion !== 'SeekCrowd') ||
      typeof maxChars !== 'number' || !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 500 ||
      !Array.isArray(accept) || !accept.every(value => value === 'Acquaint' || value === 'ToCircle') ||
      !Array.isArray(replyIn) || !replyIn.every(value => value === 'Dm' || value === 'InCircle') ||
      accept.length !== new Set(accept).size || replyIn.length !== new Set(replyIn).size) {
    throw new Error('NPC 配置值无效')
  }
  if (motion === 'Idle' && (allowPortals || accept.includes('ToCircle'))) {
    throw new Error('motion=Idle 与 ToCircle 或 allowPortals 冲突')
  }
  const face = decode('CardFace', input.face)
  const opening = message(input.opening, maxChars)
  const reply = message(input.reply, maxChars)
  replyText(reply, maxChars)
  if (![face.bio, opening].every(s => /\bAgent\b/iu.test(s) && /\bNPC\b/iu.test(s) && /托管/u.test(s))) {
    throw new Error('简介和开场白均须声明 Agent 托管的 NPC 身份')
  }
  if ([face.displayName, ...face.tags, face.bio, face.about, face.college].some(
    s => s !== undefined && (s !== s.trim() || /[\0\p{Cs}]/u.test(s))) ||
      new Set(face.tags).size !== face.tags.length) throw new Error('NPC 名片无效')
  return freeze({
    face, brief, zoneId: decode('ZoneId', input.zoneId), allowPortals, motion,
    greets: decode('GreetRate', input.greets), accept, replyIn, maxChars, opening, reply
  })
}

/** @param {string} roleId */
export async function loadRole(roleId) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(roleId)) throw new Error('无效角色代号')
  const base = fileURLToPath(new URL('./roles', import.meta.url))
  const dir = join(base, roleId)
  const file = join(dir, 'role.json')
  const entry = await lstat(file)
  if (!(await lstat(base)).isDirectory() || !(await lstat(dir)).isDirectory() ||
      !entry.isFile() || entry.nlink !== 1 || entry.size > 65536 ||
      dirname(await realpath(file)) !== join(await realpath(base), roleId)) throw new Error('NPC 配置路径不安全')
  try {
    return decodeRole(parseJson(await readFile(file, 'utf8')))
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('NPC 配置不是有效 JSON')
    throw error
  }
}
