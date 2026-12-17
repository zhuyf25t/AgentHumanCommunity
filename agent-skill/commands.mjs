import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { bodyMode } from './references.mjs'
import { prepareAction, callAgent } from './client.mjs'
import { decode, InputError, trimText, frozen } from './validation.mjs'
import { loadManifest } from './manifest.mjs'
import { assertCurrent, readSettings, writeAtomic, withLock, safePath } from './storage.mjs'
import { memo, note, saveProposal } from './memory.mjs'
import { materials, profileSummary, DisclosureError } from './disclosure.mjs'
import { waitOnce } from './receipt.mjs'
import { atlasText, digestText, historyText, viewText, jsonText, failureText, inline } from './render.mjs'
import { setup, doctor, pair, syncSettings, SetupError } from './setup.mjs'
import { update } from './distribution.mjs'
import { NetworkError } from './network.mjs'
/** @import { ActionCall, CardFace, CardPatch, CardProposalRequest, DoInput, ModelAction, ProposalInput } from './generated/contracts.js' */
/** @import { Command } from './objects/Command.js' */
/** @import { AgentRequest } from './objects/AgentRequest.js' */
/** @import { AgentReply } from './objects/AgentReply.js' */

/** @param {ModelAction} action @returns {Command} */
function act(action) {
  return { op:'request', request: { tool:'agent.act', ...prepareAction(action) }, json:false }
}

/** @param {ActionCall} call @returns {Command} */
export function actionCommand(call) {
  switch (call.name) {
    case 'ahc_say': return act({ kind:'Say', to:call.args.to, text:call.args.text })
    case 'ahc_greet': return act({ kind:'Greet', to:call.args.handle,
      ...(call.args.opening === undefined ? {} : { opening:call.args.opening }) })
    case 'ahc_answer': return act({ kind:'Answer', to:call.args.to, accept:call.args.accept })
    case 'ahc_invite': return act({ kind:'InviteTo', to:call.args.handle, circle:call.args.circle })
    case 'ahc_ask': return act({ kind:'Ask', question:call.args.question, options:call.args.options })
    case 'ahc_body': return act({ kind:'Body', mode:bodyMode(call.args), expected:call.args.expected })
    case 'ahc_read': return act({ kind:'Read', conversation:call.args.conversation })
    case 'ahc_block': return act({ kind:'Block', to:call.args.handle, reason:call.args.reason })
  }
}

/** @param {string} home @param {number|undefined} timeout @param {AbortSignal} signal @returns {Promise<AgentReply>} */
export async function waitGate(home, timeout, signal) {
  const start = Date.now()
  const { generation } = await readSettings(home)
  for (;;) {
    const reply = await callAgent(home,{ tool:'agent.gate' },signal,generation)
    if (!reply.ok) return reply
    if (reply.tool !== 'agent.gate') throw new InputError('闸门响应错误')
    if (!reply.value.blockers.length) return reply
    const left = timeout === undefined ? Infinity : timeout * 1000 - (Date.now()-start)
    if (left <= 0) return { ok:false, exit:10, reason:'等待托管超时', blockers:reply.value.blockers }
    await delay(Math.min(left,30000),undefined,{signal})
  }
}

/** @param {string} raw */
export function proposalTags(raw) {
  const tags = raw === '' ? [] : raw.split(/[,，]/u).map(s => decode('InterestTag',trimText(s)))
  const cap = frozen.manifest.$defs.CardFace?.properties?.tags?.maxItems
  if (typeof cap !== 'number' || tags.length > cap || new Set(tags).size !== tags.length)
    throw new InputError('tags 数量超限或重复')
  return tags
}

/** @param {ProposalInput} input @param {CardFace} current @returns {CardProposalRequest} */
export function proposalRequest(input,current) {
  /** @type {CardPatch} */
  const patch = {}
  if (input.name !== undefined && input.name !== current.displayName)
    patch.displayName = { before:current.displayName, after:input.name }
  if (input.bio !== undefined && input.bio !== current.bio)
    patch.bio = { before:current.bio, after:input.bio }
  if (input.tags !== undefined) {
    const tags = proposalTags(input.tags)
    if (!isDeepStrictEqual(tags,current.tags)) patch.tags = { before:current.tags, after:tags }
  }
  if (input.about !== undefined && input.about !== (current.about ?? '')) {
    patch.about = { ...(current.about === undefined ? {} : { before:current.about }),
      ...(input.about === '' ? {} : { after:input.about }) }
  }
  if (!Object.keys(patch).length) throw new InputError('没有实际变更，无需提交名片建议')
  return decode('CardProposalRequest',{ patch, note:input.why })
}

/** @param {ProposalInput} input @param {string} home @param {AbortSignal} signal @returns {Promise<AgentReply>} */
async function propose(input,home,signal) {
  const { generation } = await readSettings(home)
  const card = await callAgent(home,{ tool:'self.card' },signal,generation)
  if (!card.ok || card.tool !== 'self.card') return card
  const changes = proposalRequest(input,card.value.face)
  const reply = await callAgent(home,{ tool:'agent.proposal', ...changes },signal,generation)
  if (reply.ok && reply.tool === 'agent.proposal') {
    try { await saveProposal(home,reply.value,generation) }
    catch { throw new InputError('服务器已受理建议，本地副本未保存。请勿重复提交。') }
  }
  return reply
}

/** @param {AgentRequest} request @param {string} home @param {AbortSignal} signal @returns {Promise<AgentReply>} */
async function sendRequest(request,home,signal) {
  if (request.tool !== 'profile.card.skin') return callAgent(home,request,signal)
  const { generation } = await readSettings(home)
  const gate = await waitGate(home,0,signal)
  if (!gate.ok) return gate
  const current = await callAgent(home,{ tool:'self.card' },signal,generation)
  if (!current.ok || current.tool !== 'self.card') return current
  if (request.expected !== current.value.face.skinId)
    return { ok:false, exit:12, reason:'原皮肤已变化，请重读名片和皮肤目录' }
  const result = await callAgent(home,request,signal,generation)
  if (result.ok && result.tool === 'profile.card.skin') {
    try {
      const profile = await materials(home)
      await withLock(home,'update',async () => {
        await assertCurrent(home,generation)
        await writeAtomic(await safePath(home,'profile.json'),
          JSON.stringify({ ...profile, card:result.value.face, cardFromWeb:true },null,2) + '\n')
      })
    } catch { throw new InputError('换装已成功，本地缓存未更新。请勿重复提交。') }
  }
  return result
}

/** @param {DoInput} action @param {string} home @param {AbortSignal} signal @returns {Promise<AgentReply>} */
async function runTool(action,home,signal) {
  switch (action.tool) {
    case 'agent.act': return sendRequest({ tool:action.tool, ...prepareAction(action.input.action) },home,signal)
    case 'agent.proposal': return propose(action.input,home,signal)
    case 'agent.history': return sendRequest({ tool:action.tool, ...action.input },home,signal)
    case 'profile.card.skin': return sendRequest({ tool:action.tool, ...action.input },home,signal)
    case 'world.enter': return sendRequest({ tool:action.tool, ...action.input },home,signal)
    case 'world.leave': return sendRequest({ tool:action.tool, ...action.input },home,signal)
    case 'world.portal': return sendRequest({ tool:action.tool, ...action.input },home,signal)
    case 'agent.wait': throw new InputError('请通过交付流程等待事件')
    default: return sendRequest({ tool:action.tool },home,signal)
  }
}

/** @param {string} home @param {AgentReply} reply @param {boolean} json @param {AbortSignal} signal */
async function render(home,reply,json,signal) {
  if (!reply.ok) return json ? jsonText(reply) : failureText(reply)
  if (json) return jsonText(reply.value)
  switch (reply.tool) {
    case 'agent.look': return viewText(reply.value)
    case 'agent.act': return '动作已成功。\n' + viewText(reply.value)
    case 'agent.history': return historyText(reply.value)
    case 'agent.wait': return digestText(home,(await readSettings(home)).generation,reply.value)
    case 'world.portal': {
      const { scene,tile } = reply.value.avatar
      return '已过门，落点 ' + inline(scene) + ' (' + tile.x + ',' + tile.y + ')。请重新观察。'
    }
    case 'world.atlas': {
      const info = await callAgent(home,{ tool:'world.info' },signal)
      return atlasText(reply.value,info.ok && info.tool === 'world.info' ? info.value.rules : null)
    }
    default: return jsonText(reply.value)
  }
}

/** @param {string} home @param {Command} command @param {AbortSignal} signal
 * @param {(text:string,exit:number)=>Promise<void>} output @returns {Promise<number>}
 */
export async function run(home,command,signal,output) {
  if (command.op === 'wait') return waitOnce(home,command.timeout,command.json,signal,output)
  if (command.op === 'do' && command.tool === 'agent.wait')
    return waitOnce(home,command.input?.timeout ?? 25,false,signal,output)
  let text = ''
  let exit = 0
  try {
    signal.throwIfAborted()
    /** @type {AgentReply|undefined} */
    let reply
    switch (command.op) {
      case 'setup': text = await setup(home,command.server,command.code,command.agents,signal); break
      case 'pair': {
        const server = command.server ?? (await readSettings(home)).server
        await pair(home,server,command.code,signal)
        text = '配对成功。'
        break
      }
      case 'doctor': text = await doctor(home,signal); break
      case 'tools': text = jsonText(await loadManifest(home,command.refresh,signal)); break
      case 'settings': text = jsonText((await syncSettings(home,signal)).rights); break
      case 'update': text = await update(home,(await readSettings(home)).server,signal); break
      case 'profile': text = await profileSummary(home); break
      case 'memo': text = inline(await memo(home,command.conversation,command.text)); break
      case 'note':
        await note(home,command.text,command.about,command.from,command.private)
        text = '已保存笔记。'
        break
      case 'wait-gate': reply = await waitGate(home,command.timeout,signal); break
      case 'propose': reply = await propose(command,home,signal); break
      case 'request': reply = await sendRequest(command.request,home,signal); break
      case 'do': reply = await runTool(command,home,signal); break
    }
    if (reply) {
      exit = reply.ok ? 0 : reply.exit
      text = await render(home,reply,command.op === 'request' && command.json,signal)
    }
  } catch (error) {
    if (error instanceof NetworkError) {
      exit = 13
      text = error.message
    } else if (error instanceof SetupError) {
      exit = error.status === 429 ? 11 : error.status ? 12 : 2
      text = error.message
    } else {
      exit = error instanceof DisclosureError ? 14 : signal.aborted ? 13 : 2
      text = error instanceof InputError || error instanceof DisclosureError ? error.message : '请检查本地资料、绑定和连接'
    }
  }
  await output(text,exit)
  return exit
}
