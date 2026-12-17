import { isDeepStrictEqual } from 'node:util'
import { exchange, serverUrl } from './network.mjs'
import { safePath, readOptional, readSettings, assertCurrent, withLock, writeAtomic } from './storage.mjs'
import { canonical, decode, frozen, InputError, parseJson } from './validation.mjs'
import { checkedView, checkedDigest } from './receipt.mjs'
/** @import { AgentRequest } from './objects/AgentRequest.js' */
/** @import { AgentReply } from './objects/AgentReply.js' */
/** @import { Manifest } from './objects/Manifest.js' */

export const manifest = frozen.manifest

/** @param {string} bytes */
function compatible(bytes) {
  if (!isDeepStrictEqual(parseJson(bytes),manifest)) throw new InputError('服务契约已经变化，请更新工具包')
}

/** @param {string} home @param {boolean} refresh @param {AbortSignal} signal */
export async function loadManifest(home, refresh, signal) {
  const settings = await readSettings(home)
  const cache = await safePath(home,'cache','tools.json')
  const bytes = refresh ? null : await readOptional(cache)
  if (bytes === null) {
    const request = new Request(settings.server + '/api/v1/agent/tools', { redirect: 'error' })
    const response = await exchange(home,request,30000,signal)
    if (!response.ok) throw new InputError('无法读取服务工具清单 HTTP ' + response.status)
    const raw = new Uint8Array(await response.arrayBuffer())
    compatible(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    await withLock(home,'update',async () => {
      await assertCurrent(home,settings.generation)
      await writeAtomic(cache,raw)
    })
  } else compatible(bytes)
  await assertCurrent(home,settings.generation)
  return manifest
}

/** @param {string} name @param {unknown} args */
export function decodeTool(name, args) {
  if (!manifest.tools.some(t => t.name === name)) {
    const candidates = manifest.tools.filter(t => t.name.split('.')[0] === name.split('.')[0]).map(t => t.name)
    throw new InputError('工具名无效。' + candidates.join('、'))
  }
  return decode('DoInput',canonical(args === undefined ? { tool: name } : { tool: name, input: args }))
}

/** @param {AgentRequest} request */
function values(request) {
  const { tool, ...rest } = request
  if (tool === 'agent.act' && 'key' in rest) {
    decode('IdempotencyKey', rest.key)
    if (request.tool !== 'agent.act' || !['Ask','InviteTo'].includes(request.action.kind)) throw new InputError('禁止额外的重试键')
    const { key, ...body } = rest
    return body
  }
  return rest
}

/** @param {AgentRequest} request */
export function checkRequest(request) {
  const data = values(request)
  switch (request.tool) {
    case 'self.card':
      if (Object.keys(data).length) throw new InputError('self.card 不接受参数')
      return
    case 'agent.act': decode('Input_agent_act',data); return
    case 'agent.gate': decode('Input_agent_gate',data); return
    case 'agent.history': decode('Input_agent_history',data); return
    case 'agent.look': decode('Input_agent_look',data); return
    case 'agent.proposal': decode('Input_agent_proposal',data); return
    case 'agent.settings': decode('Input_agent_settings',data); return
    case 'agent.wait': decode('Input_agent_wait',data); return
    case 'identity.me': decode('Input_identity_me',data); return
    case 'profile.card.skin': decode('Input_profile_card_skin',data); return
    case 'profile.skins': decode('Input_profile_skins',data); return
    case 'world.atlas': decode('Input_world_atlas',data); return
    case 'world.enter': decode('Input_world_enter',data); return
    case 'world.info': decode('Input_world_info',data); return
    case 'world.leave': decode('Input_world_leave',data); return
    case 'world.portal': decode('Input_world_portal',data); return
    default: throw new InputError('未知操作')
  }
}

/** @param {AgentRequest} request @param {Manifest} contract @param {string} server @param {string|undefined} token */
export function buildRequest(request, contract, server, token) {
  checkRequest(request)
  if (contract !== manifest && !isDeepStrictEqual(contract,manifest)) throw new InputError('清单不兼容')
  const entry = request.tool === 'self.card'
    ? { method: 'GET', path: '/api/v1/profile/self-card', auth: 'bearer', csrf: false, input: null }
    : manifest.tools.find(t => t.name === request.tool)
  if (!entry) throw new InputError('未登记的操作')
  const base = serverUrl(server)
  const url = new URL(base.href.replace(/\/$/, '') + entry.path)
  if (url.origin !== base.origin || url.pathname !== base.pathname.replace(/\/$/,'') + entry.path ||
      !/^\/api\/v1\/[a-z/-]+$/.test(entry.path)) throw new InputError('目的地址错误')
  const fields = values(request)
  const headers = new Headers({ Accept: 'application/json' })
  if (entry.auth === 'bearer') {
    if (!token || !/^[a-zA-Z0-9_-]+$/.test(token)) throw new InputError('请先完成配对')
    headers.set('Authorization','Bearer ' + token)
  }
  if (entry.csrf) headers.set('X-AHC-CSRF','1')
  if (request.tool === 'agent.act' && request.key) headers.set('Idempotency-Key',request.key)
  if (entry.input?.query) {
    for (const [name,value] of Object.entries(fields)) url.searchParams.set(name,String(value))
  }
  if (entry.input?.body) headers.set('Content-Type','application/json')
  return new Request(url, { method: entry.method, headers, redirect: 'error',
    ...(entry.input?.body ? { body: JSON.stringify(fields) } : {}) })
}

/** @param {AgentRequest} request @param {number} status @param {unknown} body @returns {AgentReply} */
export function decodeReply(request,status,body) {
  try {
    if (status !== 200) {
      const error = decode('CommandError',body)
      if (frozen.status[error.kind] !== status) throw new InputError('错误码与状态不符')
      if (error.kind === 'Paused') return { ok:false, exit:10, status, reason:error.kind, blockers:error.blockers }
      if (error.kind === 'RateLimited') return { ok:false, exit:11, status, reason:error.kind, retryAfterMs:error.retryAfterMs }
      const reason = error.kind === 'Forbidden' || error.kind === 'Conflict' ? error.reason : error.kind
      return { ok:false, exit:12, status, reason }
    }
    const { tool } = request
    switch (tool) {
      case 'self.card': return { ok:true, tool, value: decode('PlayerCard',body) }
      case 'agent.act': return { ok:true, tool, value: checkedView(decode('Output_agent_act',body)) }
      case 'agent.gate': return { ok:true, tool, value: decode('Output_agent_gate',body) }
      case 'agent.history': return { ok:true, tool, value: decode('Output_agent_history',body) }
      case 'agent.look': return { ok:true, tool, value: checkedView(decode('Output_agent_look',body)) }
      case 'agent.proposal': return { ok:true, tool, value: decode('Output_agent_proposal',body) }
      case 'agent.settings': return { ok:true, tool, value: decode('Output_agent_settings',body) }
      case 'agent.wait': {
        const start = { after:request.after ?? 0, ...(request.epoch ? { epoch:request.epoch } : {}) }
        return { ok:true,tool,value:checkedDigest(start,body) }
      }
      case 'identity.me': return { ok:true, tool, value: decode('Output_identity_me',body) }
      case 'profile.card.skin': return { ok:true, tool, value: decode('Output_profile_card_skin',body) }
      case 'profile.skins': return { ok:true, tool, value: decode('Output_profile_skins',body) }
      case 'world.atlas': return { ok:true, tool, value: decode('Output_world_atlas',body) }
      case 'world.enter': return { ok:true, tool, value: decode('Output_world_enter',body) }
      case 'world.info': return { ok:true, tool, value: decode('Output_world_info',body) }
      case 'world.leave': return { ok:true, tool, value: decode('Output_world_leave',body) }
      case 'world.portal': return { ok:true, tool, value: decode('Output_world_portal',body) }
    }
  } catch {
    return { ok:false, exit:12, status, reason:'服务响应不符合契约，请核对实际状态' }
  }
}
