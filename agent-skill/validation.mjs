import validators from './generated/validators.cjs'
import data from './generated/data.mjs'
/** @import { Decoded } from './generated/contracts.js' */

export class InputError extends Error {}

/** @param {unknown} value */
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
}
freeze(data)
export const frozen = data

/** @param {unknown} x @param {string} [path] @param {number} [depth] */
function validJson(x, path = '$', depth = 0) {
  if (depth > 64) throw new InputError('JSON 层级过深')
  if (x === null || typeof x === 'boolean') return
  if (typeof x === 'string' && !/[\ud800-\udfff]/u.test(x)) return
  // Continuous quantities and their schema bounds can exceed MAX_SAFE_INTEGER.
  // Integer fields retain their own exact limits in the compiled validators.
  if (typeof x === 'number' && Number.isFinite(x)) return
  if (Array.isArray(x)) {
    for (let i = 0; i < x.length; i++) validJson(x[i],path + '[' + i + ']',depth + 1)
    return
  }
  if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
    for (const [name, v] of Object.entries(x)) validJson(v,path + '.' + name,depth + 1)
    return
  }
  throw new InputError(path + ' 不是有效的 JSON 值')
}

/** Reject repeated members before JSON.parse can silently keep only the last value.
 * @param {string} raw @returns {unknown}
 */
export function parseJson(raw) {
  const fail = () => new InputError('JSON 格式错误、数字精度不足或包含重复字段')
  /** @type {Set<string>[]} */
  const stack = []
  for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const token = match[0]
    if (token === '{') stack.push(new Set())
    else if (token === '}') stack.pop()
    else if (token.endsWith(':')) {
      const seen = stack.at(-1)
      if (!seen) throw fail()
      let name
      try { name = JSON.parse(token.slice(0,-1)) } catch { throw fail() }
      if (seen.has(name)) throw fail()
      seen.add(name)
    } else if (!token.startsWith('"') && Number.isInteger(Number(token)) && /[.Ee]/.test(token)) {
      const [mantissa = '', exponent = '0'] = token.toLowerCase().split('e')
      const fraction = mantissa.split('.')[1]?.length ?? 0
      const trailing = fraction - Number(exponent)
      if (trailing > 0 && /[1-9]/.test(mantissa.replace('.','').slice(-trailing))) throw fail()
    }
  }
  try {
    /** @type {unknown} */
    const decoded = JSON.parse(raw)
    validJson(decoded)
    return decoded
  } catch { throw fail() }
}

/** @template {keyof Decoded} K @param {K} key @param {unknown} value @returns {Decoded[K]} */
export function decode(key, value) {
  validJson(value)
  const validate = validators[key]
  if (Object.hasOwn(validators,key) && validate(value)) return value
  const errors = validate?.errors ?? []
  const relevant = errors.filter(e => !['oneOf','anyOf','const','enum'].includes(e.keyword))
  const field = (relevant.length ? relevant : errors).sort((a,b) => b.instancePath.length-a.instancePath.length)[0]
  const missing = field?.params.missingProperty
  throw new InputError(key + (field?.instancePath ?? '') +
    (typeof missing === 'string' ? '/' + missing : '') + ' ' + (field?.message ?? '字段不符合契约'))
}

/** @param {string} text */
export const trimText = text => text.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')

/** @param {unknown} value @returns {unknown} */
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([name, item]) => {
    if (name === 'options' && Array.isArray(item)) {
      const options = item.map(x => typeof x === 'string' ? trimText(x) : x)
      if (new Set(options).size !== options.length) throw new InputError('options 不能重复')
      return [name,options]
    }
    if (typeof item === 'string' && ['text','reason','opening','why','bio','name','about','question'].includes(name)) {
      const normalized = trimText(item)
      if (name === 'about' && item && !normalized) throw new InputError('about 不能只含空白')
      return [name, normalized]
    }
    return [name,canonical(item)]
  }))
}
