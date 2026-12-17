import { canonical, decode, frozen, InputError } from './validation.mjs'
import { actionCommand, run, proposalTags } from './commands.mjs'
import { WatchError } from './watch.mjs'
/** @import { ModelCall } from './generated/contracts.js' */
/** @import { Command } from './objects/Command.js' */
/** @import { Watch } from './watch.mjs' */

export function listTools() {
  return structuredClone(frozen.tools)
}

/** @param {string} name @param {unknown} raw @returns {ModelCall} */
function checkCall(name,raw) {
  const args = canonical(raw)
  switch (name) {
    case 'ahc_say': return { name, args:decode(name,args) }
    case 'ahc_greet': return { name, args:decode(name,args) }
    case 'ahc_answer': return { name, args:decode(name,args) }
    case 'ahc_invite': return { name, args:decode(name,args) }
    case 'ahc_ask': return { name, args:decode(name,args) }
    case 'ahc_body': return { name, args:decode(name,args) }
    case 'ahc_read': return { name, args:decode(name,args) }
    case 'ahc_block': return { name, args:decode(name,args) }
    case 'ahc_wait': return { name, args:decode(name,args) }
    case 'ahc_look': return { name, args:decode(name,args) }
    case 'ahc_use_portal': return { name, args:decode(name,args) }
    case 'ahc_history': return { name, args:decode(name,args) }
    case 'ahc_memo': return { name, args:decode(name,args) }
    case 'ahc_gate': return { name, args:decode(name,args) }
    case 'ahc_do': return { name, args:decode(name,args) }
    case 'ahc_profile': return { name, args:decode(name,args) }
    case 'ahc_note': return { name, args:decode(name,args) }
    case 'ahc_list_skins': return { name, args:decode(name,args) }
    case 'ahc_change_skin': return { name, args:decode(name,args) }
    case 'ahc_propose': return { name, args:decode(name,args) }
    default: throw new InputError('未知工具名')
  }
}

/** @param {string} name @param {unknown} args @returns {{ command: Command, thenWait:boolean }} */
export function parseTool(name,args) {
  const call = checkCall(name,args)
  const thenWait = 'then_wait' in call.args ? call.args.then_wait !== false : true
  switch (call.name) {
    case 'ahc_say': case 'ahc_greet': case 'ahc_answer': case 'ahc_invite':
    case 'ahc_ask': case 'ahc_body': case 'ahc_block':
      return { command:actionCommand(call), thenWait }
    case 'ahc_read': return { command:actionCommand(call), thenWait:false }
    case 'ahc_gate': return { command:{ op:'wait-gate', timeout:call.args.timeout ?? 20 }, thenWait }
    case 'ahc_wait':
      return { command:{ op:'wait', timeout:call.args.timeout ?? 25, json:false }, thenWait:false }
    case 'ahc_look': return { command:{ op:'request', request:{ tool:'agent.look' }, json:false }, thenWait:false }
    case 'ahc_history': return { command:{ op:'request', request:{ tool:'agent.history', ...call.args }, json:false }, thenWait:false }
    case 'ahc_use_portal': return { command:{ op:'request', request:{ tool:'world.portal', ...call.args }, json:false }, thenWait:false }
    case 'ahc_list_skins': return { command:{ op:'request', request:{ tool:'profile.skins' }, json:false }, thenWait:false }
    case 'ahc_change_skin': return { command:{ op:'request', request:{ tool:'profile.card.skin', ...call.args }, json:false }, thenWait:false }
    case 'ahc_memo': return { command:{ op:'memo', ...call.args }, thenWait:false }
    case 'ahc_profile': return { command:{ op:'profile' }, thenWait:false }
    case 'ahc_note': return { command:{ op:'note', ...call.args, private:call.args.private ?? false }, thenWait:false }
    case 'ahc_propose':
      if (call.args.tags !== undefined) proposalTags(call.args.tags)
      return { command:{ op:'propose', ...call.args }, thenWait:false }
    case 'ahc_do':
      if (call.args.tool === 'agent.wait') return {
        command:{ op:'wait', timeout:call.args.input?.timeout ?? 25, json:false }, thenWait:false
      }
      if (call.args.tool === 'agent.proposal' && call.args.input.tags !== undefined) proposalTags(call.args.input.tags)
      return { command:{ op:'do', ...call.args }, thenWait:false }
  }
}

/** @param {string} home @param {Watch} watch @param {string} name @param {unknown} args
 * @param {AbortSignal} signal @param {(text:string,isError:boolean)=>Promise<void>} send */
export async function callTool(home,watch,name,args,signal,send) {
  const { command, thenWait } = parseTool(name,args)
  let sent = false
  let result = ''
  let success = false
  /** @param {string} text @param {boolean} isError */
  async function respond(text,isError) {
    sent = true
    await send(text,isError)
  }
  try {
    if (command.op !== 'wait') {
      const code = await run(home,command,signal,async text => { result = text })
      success = code === 0
      if (success && (
        (command.op === 'request' && command.request.tool === 'agent.act' && command.request.action.kind === 'Body') ||
        (command.op === 'do' && command.tool === 'agent.act' && command.input.action.kind === 'Body')
      )) watch.manualBody()
      if (!thenWait || !success) return respond(result,!success)
    }
    await watch.take(command.op === 'wait' ? command.timeout : 25,signal,
      text => respond(result ? result + '\n' + text : text,false))
  } catch (error) {
    if (sent) return
    if (error instanceof WatchError) {
      return respond((success ? result + '\n操作已经成功，请勿重复执行。\n' : '') + error.message,!success)
    }
    await respond(success ? result + '\n操作已经成功，后续等待未完成，请勿重复执行。' :
      signal.aborted ? '调用已取消，请核对已发出的操作。' : '等待失败，请检查配对、当前控制权和连接。', !success)
  }
}
