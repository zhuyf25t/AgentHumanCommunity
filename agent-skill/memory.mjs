/** @import { ConversationId, AskId, AskOutcome, Handle, CardProposal } from './generated/contracts.js' */
import { createHash } from 'node:crypto'
import { decode, parseJson } from './validation.mjs'
import { assertCurrent, readOptional, readSettings, safePath, withLock, writeAtomic } from './storage.mjs'
import { inline } from './render.mjs'

/** @param {string} home @param {string} generation */
export async function bindingDirectory(home, generation) {
  const current = await readSettings(home)
  if (current.generation !== generation) throw new Error('绑定已变更，请重新读取。')
  // Never use an untrusted host name or a generation as a path component.
  return createHash('sha256').update(JSON.stringify([current.server, current.accountId, generation])).digest('hex')
}

/** @param {string} home @param {string} generation @param {...string} parts */
export async function bindingPath(home, generation, ...parts) {
  return safePath(home, '.bindings', await bindingDirectory(home, generation), ...parts)
}

/** @param {string} text @param {number} limit */
function checkedText(text, limit) {
  if (typeof text !== 'string' || /[\u0000\ud800-\udfff]/u.test(text) || Array.from(text).length > limit) {
    throw new Error(`正文须为有效文本，至多 ${limit} 个 Unicode 码点。`)
  }
  return text
}

/** @param {string} home @param {ConversationId} conversation @param {string} [text] @param {string} [expected] */
export async function memo(home, conversation, text, expected) {
  const id = decode('ConversationId', conversation).toLowerCase()
  const generation = expected ?? (await readSettings(home)).generation
  const path = await bindingPath(home, generation, 'chats', id + '.md')
  if (text === undefined) {
    const value = await readOptional(path)
    await assertCurrent(home, generation)
    return checkedText(value ?? '', 1500)
  }
  checkedText(text, 1500)
  await withLock(home, 'update', async () => {
    await assertCurrent(home, generation)
    await writeAtomic(path, text)
  })
  return text
}

/** @param {string} home @param {string} text @param {Handle|undefined} about
 *  @param {ConversationId|undefined} from @param {boolean} privateNote */
export async function note(home, text, about, from, privateNote) {
  const body = inline(checkedText(text, 500)).trim()
  if (!body) throw new Error('笔记不能为空。')
  const target = about === undefined ? '' : ' @' + decode('Handle', about)
  const origin = from === undefined ? '' : ' 会话=' + decode('ConversationId', from).toLowerCase()
  // A conversation ID alone never proves the material was public.
  const bucket = privateNote || from !== undefined ? 'private' : 'public'
  const { generation } = await readSettings(home)
  await withLock(home, 'update', async () => {
    const path = await bindingPath(home, generation, 'memory', bucket, 'notes.md')
    const existing = await readOptional(path) ?? ''
    const separator = existing.length && !existing.endsWith('\n') ? '\n' : ''
    await writeAtomic(path, existing + separator + `- ${new Date().toISOString()}${target}${origin} ｜ ${body}\n`)
  })
}

/** @param {unknown} options @returns {string[]} */
function checkedOptions(options) {
  if (!Array.isArray(options) || options.length < 2 || options.length > 4) throw new Error('请示选项数量错误。')
  const list = Array.from(options, (/** @type {unknown} */ value) => {
    if (typeof value !== 'string' || value.trim() === '') throw new Error('请示选项不能为空。')
    return checkedText(value.trim(), 20)
  })
  if (new Set(list).size !== list.length) throw new Error('请示选项重复。')
  return list
}

/** @param {string} path @returns {Promise<Map<string, string[]>>} */
async function readAsks(path) {
  const raw = await readOptional(path)
  if (raw === null) return new Map()
  try {
    /** @type {unknown} */
    const stored = parseJson(raw)
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) throw new Error()
    /** @type {Map<string, string[]>} */
    const records = new Map()
    for (const [id, options] of Object.entries(stored)) {
      const key = decode('AskId', id).toLowerCase()
      if (records.has(key)) throw new Error()
      records.set(key, checkedOptions(options))
    }
    return records
  } catch {
    throw new Error('本地 asks.json 损坏，请先备份并修复，不能依靠编号前缀恢复。')
  }
}

/** @param {string} home @param {string} generation @param {AskId} ask @param {string[]|null} options */
export async function rememberAsk(home, generation, ask, options) {
  const id = decode('AskId', ask).toLowerCase()
  const next = options === null ? null : checkedOptions(options)
  await withLock(home, 'update', async () => {
    const path = await bindingPath(home, generation, 'asks.json')
    const records = await readAsks(path)
    if (next === null) {
      if (!records.delete(id)) return
    } else {
      const previous = records.get(id)
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(next)) throw new Error('同一请示编号已有不同选项，请核对原问题。')
        return
      }
      records.set(id, next)
    }
    await writeAtomic(path, JSON.stringify(Object.fromEntries(records)) + '\n')
  })
}

/** @param {string} home @param {string} generation @param {AskId} ask */
export async function forgetAsk(home, generation, ask) {
  await rememberAsk(home, generation, ask, null)
}

/** @param {string} home @param {string} generation @param {AskId} ask @param {AskOutcome} outcome */
export async function answerLabel(home, generation, ask, outcome) {
  const id = decode('AskId', ask).toLowerCase()
  const result = decode('AskOutcome', outcome)
  if (result.kind === 'Expired') return '已过期'
  const options = (await readAsks(await bindingPath(home, generation, 'asks.json'))).get(id)
  await assertCurrent(home, generation)
  const label = `选择了第 ${result.index + 1} 项`
  if (!options) return label
  const value = options[result.index]
  if (value === undefined) throw new Error('请示回答超出原问题的选项范围。')
  return label + ' · ' + inline(value)
}

/** @param {string} home @param {CardProposal} proposal @param {string} [expected] */
export async function saveProposal(home, proposal, expected) {
  try {
    const { id, patch, note, createdAt } = decode('CardProposal', proposal)
    const generation = expected ?? (await readSettings(home)).generation
    await withLock(home, 'update', async () => {
      const path = await bindingPath(home, generation, 'proposals', id.toLowerCase() + '.json')
      await writeAtomic(path, JSON.stringify({ patch, note, createdAt }, null, 2) + '\n')
    })
  } catch {
    throw new Error('服务端已受理名片建议，本地副本未保存。请核对网页记录，勿重复提交。')
  }
}
