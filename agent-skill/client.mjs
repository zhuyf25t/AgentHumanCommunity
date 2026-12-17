import { randomUUID } from 'node:crypto'
import { assertCurrent, readBinding, journal } from './storage.mjs'
import { checkRequest, buildRequest, decodeReply, loadManifest, manifest } from './manifest.mjs'
import { decode, canonical, InputError, parseJson } from './validation.mjs'
import { protectWrite, DisclosureError } from './disclosure.mjs'
import { rememberAsk, forgetAsk } from './memory.mjs'
import { exchange, NetworkError } from './network.mjs'
/** @import { AgentRequest } from './objects/AgentRequest.js' */
/** @import { AgentReply } from './objects/AgentReply.js' */
/** @import { ModelAction, ActRequest, AskId } from './generated/contracts.js' */

/** @param {ModelAction} action @returns {ActRequest} */
export function prepareAction(action) {
  const checked = decode('ModelAction',canonical(action))
  switch (checked.kind) {
    case 'Say': case 'Greet': case 'DrawCircle':
      return decode('ActRequest',{ action:{ ...checked, key: randomUUID() } })
    default: return decode('ActRequest',{ action:checked })
  }
}

/** @param {string} home @param {AbortSignal} signal */
export async function getRelations(home,signal) {
  const { settings,token } = await readBinding(home)
  const actor = await callAgent(home,{ tool:'identity.me' },signal,settings.generation)
  if (!actor.ok || actor.tool !== 'identity.me' || actor.value.account.id !== settings.accountId ||
      actor.value.via !== 'Agent') throw new DisclosureError('身份未核实')
  const req = new Request(settings.server + '/api/v1/social/relations',{
    headers: { Authorization:'Bearer ' + token, Accept:'application/json' }, redirect:'error'
  })
  await assertCurrent(home,settings.generation)
  const reply = await exchange(home,req,30000,signal)
  if (!reply.ok) throw new DisclosureError('无法核对会话资格')
  const relations = decode('Relations',parseJson(await reply.text()))
  await assertCurrent(home,settings.generation)
  return { me:settings.accountId, relations }
}

/** @param {AgentRequest} request @returns {AgentRequest} */
function retryKey(request) {
  if (request.tool !== 'agent.act') return request
  const action = request.action
  if (action.kind === 'Ask' || action.kind === 'InviteTo')
    return { tool:request.tool, action, key:request.key ?? decode('IdempotencyKey',randomUUID()) }
  return request
}

/** @param {string} home @param {AgentRequest} initial @param {AbortSignal} signal
 * @param {string} [generation] @returns {Promise<AgentReply>}
 */
export async function callAgent(home,initial,signal,generation) {
  /** @type {AgentReply} */
  let result
  /** @type {number | null} */
  let status = null
  let submitted = false
  try {
    const input = structuredClone(initial)
    checkRequest(input)
    const request = retryKey(input)
    const { settings, token } = await readBinding(home)
    const current = generation ?? settings.generation
    await assertCurrent(home,current)
    await loadManifest(home,false,signal)
    const write = buildRequest(request,manifest,settings.server,token)
    const timeout = request.tool === 'agent.wait' ? ((request.timeout ?? 20) + 10) * 1000 : 30000
    const retryable = request.tool === 'agent.act' && (!!request.key || 'key' in request.action)
    /** @type {AskId | undefined} */
    let ask
    if (write.method !== 'GET') {
      await protectWrite(home,request,signal)
      if (request.tool === 'agent.act' && request.action.kind === 'Ask') {
        ask = decode('AskId',request.key)
        await rememberAsk(home,current,ask,request.action.options)
      }
    }
    for (let attempt = 0; ; attempt++) {
      if (attempt) await protectWrite(home,request,signal)
      await assertCurrent(home,current)
      signal.throwIfAborted()
      let response
      try {
        submitted = write.method !== 'GET'
        response = await exchange(home,write.clone(),timeout,signal)
      } catch (error) {
        if (!attempt && retryable && !signal.aborted && error instanceof NetworkError &&
            error.stage === 'timeout') continue
        throw error
      }
      status = response.status
      if (!attempt && retryable && status >= 500) continue
      try {
        result = decodeReply(request,status,parseJson(await response.text()))
      } catch {
        result = { ok:false, exit:12, status, reason: '服务响应无法解码，请先核对状态' }
      }
      await assertCurrent(home,current)
      if (result.ok && result.tool === 'identity.me' &&
        (result.value.account.id !== settings.accountId || result.value.via !== 'Agent'))
        result = { ok:false, exit:12, status, reason:'身份与绑定不符' }
      if (result.ok && result.tool === 'self.card' && result.value.accountId !== settings.accountId)
        result = { ok:false, exit:12, status, reason:'名片与绑定不符' }
      if (!result.ok && ask && status >= 400 && status < 500 && !attempt)
        await forgetAsk(home,current,ask)
      break
    }
  } catch (error) {
    if (error instanceof DisclosureError) result = { ok:false, exit:14, reason:error.message }
    else if (error instanceof NetworkError || signal.aborted) result = {
      ok:false, exit:13, reason:submitted ? '写入结果不明，请核对实际状态，勿重复执行' : '网络中断或调用已取消'
    }
    else result = { ok:false, exit:2, reason: submitted ? '写入结果不明，请先核对绑定与状态' :
      error instanceof InputError ? error.message : '请检查本地资料、绑定及访问权限' }
  }
  await journal(home,initial.tool,status,result.ok ? 0 : result.exit).catch(() => {})
  return result
}
