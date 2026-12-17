#!/usr/bin/env node
import { run } from './commands.mjs'
import { checkRequest, decodeTool } from './manifest.mjs'
import { parseTool } from './modelTools.mjs'
import { isEntrypoint, writeLine } from './entry.mjs'
import { resolveHome } from './storage.mjs'
import { canonical, decode, InputError, parseJson } from './validation.mjs'
import { handle } from './references.mjs'
/** @import { AgentRequest } from './objects/AgentRequest.js' */
/** @import { Command } from './objects/Command.js' */

const booleans = new Set(['json','private','refresh'])
const help = '用法：node ahc.mjs [--home 目录] setup|pair|doctor|tools|me|settings|gate|wait-gate|wait|look|say|greet|answer|invite|ask|body|read|history|block|act|do|propose|memo|note|profile|update'

/** @param {string} value */
function integer(value) {
  if (!/^(?:0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value))) throw new InputError('请输入非负整数')
  return Number(value)
}

/** @param {readonly string[]} argv @returns {{ home:string,command:Command }} */
export function parseCli(argv) {
  /** @type {Map<string,string>} */
  const options = new Map()
  /** @type {string[]} */
  const values = []
  let positional = false
  for (let i=0; i<argv.length; i++) {
    const part = argv[i]
    if (part === undefined) throw new InputError(help)
    if (positional || !part.startsWith('--')) { values.push(part); continue }
    if (part === '--') { positional = true; continue }
    const key = part.slice(2)
    if (options.has(key)) throw new InputError('选项不能重复')
    const value = booleans.has(key) ? 'true' : argv[++i]
    if (value === undefined || value.startsWith('--')) throw new InputError('选项缺少值')
    options.set(key,value)
  }
  /** @param {string} name */
  function take(name) {
    const value = options.get(name)
    options.delete(name)
    return value
  }
  /** @param {string} name */
  function need(name) {
    const value = take(name)
    if (value === undefined) throw new InputError('请提供 --' + name)
    return value
  }
  /** @returns {string} */
  function next() {
    const item = values.shift()
    if (item === undefined) throw new InputError(help)
    return item
  }
  const home = resolveHome(take('home'))
  const op = next()
  /** @param {AgentRequest} request @returns {Command} */
  function remote(request) {
    checkRequest(request)
    return { op:'request', request, json:!!take('json') }
  }
  /** @param {string} name @param {object} input @returns {Command} */
  function model(name,input) {
    const { command } = parseTool('ahc_' + name,input)
    if (command.op !== 'request') return command
    const request = command.request
    const keyArg = take('key')
    if (keyArg === undefined) return remote(request)
    if (request.tool !== 'agent.act') throw new InputError('此操作没有重试键')
    const key = decode('IdempotencyKey',keyArg)
    const action = request.action
    if (action.kind === 'Ask' || action.kind === 'InviteTo') return remote({ tool:'agent.act', action, key })
    if ('key' in action) return remote({ tool:'agent.act', action:{ ...action,key } })
    throw new InputError('此动作不接受重试键')
  }
  /** @returns {Command} */
  function command() {
    switch (op) {
      case 'setup': {
        const server = need('server')
        const code = take('code')
        const agents = take('agents') ?? 'auto'
        if (agents !== 'auto' && agents !== 'none' && agents !== 'codex' && agents !== 'claude')
          throw new InputError('agents 只支持 auto、codex、claude、none')
        return { op,server,agents,...(code !== undefined ? {code} : {}) }
      }
      case 'pair': {
        const server = take('server')
        return { op,code:take('code') ?? next(),...(server !== undefined ? {server} : {}) }
      }
      case 'profile': case 'settings': case 'doctor': case 'update': return { op }
      case 'tools': return { op, refresh:!!take('refresh') }
      case 'me': return remote({ tool:'identity.me' })
      case 'gate': return remote({ tool:'agent.gate' })
      case 'look': return remote({ tool:'agent.look' })
      case 'wait-gate': return options.has('timeout') ? { op, timeout:integer(need('timeout')) } : { op }
      case 'wait': {
        const timeout = integer(take('timeout') ?? '25')
        decode('WaitInput',{timeout})
        if (options.has('after') || options.has('epoch')) {
          const after = integer(need('after'))
          const epoch = decode('EventEpoch',need('epoch'))
          return remote({ tool:'agent.wait',timeout,epoch,after })
        }
        return { op,timeout,json:!!take('json') }
      }
      case 'history': {
        const conversation = decode('ConversationId',next())
        const limit = integer(take('limit') ?? '20')
        return remote({ tool:'agent.history',conversation,limit,
          ...(options.has('before') ? { before:decode('MessageSeq',integer(need('before'))) } : {}) })
      }
      case 'read': return model(op,{ conversation:next() })
      case 'say': {
        const to = next()
        return model(op,{ to:to.startsWith('@') ? '@' + handle(to) : to, text:next() })
      }
      case 'greet': return model(op,{ handle:handle(next()), ...(values.length ? {opening:next()} : {}) })
      case 'answer': {
        const to = next()
        const answer = next()
        if (answer !== 'yes' && answer !== 'no') throw new InputError('请回答 yes 或 no')
        return model(op,{ to:to.startsWith('@') ? '@' + handle(to) : {kind:'ToCircle',circle:to}, accept:answer === 'yes' })
      }
      case 'invite': return model(op,{ handle:handle(next()), circle:next() })
      case 'block': return model(op,{ handle:handle(next()), reason:next() })
      case 'ask': return model(op,{ question:next(), options:values.splice(0) })
      case 'body': {
        const mode = next()
        const expected = need('expected')
        if (mode === 'goto') {
          const parts = /^(-?\d+),(-?\d+)$/.exec(next())
          if (!parts) throw new InputError('goto 需要 x,y 两个整数')
          return model(op,{ mode,expected,target:{ x:Number(parts[1]), y:Number(parts[2]) } })
        }
        if (mode === 'stay') return model(op,{ mode,expected,circle:next() })
        if (mode === 'follow') return model(op,{ mode,expected,handle:handle(next()) })
        return model(op,{ mode,expected })
      }
      case 'do': {
        const tool = next()
        const input = decodeTool(tool,values.length ? parseJson(next()) : undefined)
        if (input.tool === 'agent.proposal') return model('propose',input.input)
        return { op,...input }
      }
      case 'act': {
        const raw = canonical(parseJson(next()))
        if (raw && typeof raw === 'object' && 'key' in raw) {
          const action = decode('AgentAction',raw)
          if (!('key' in action)) throw new InputError('动作不接受键')
          return remote({ tool:'agent.act',action })
        }
        const action = decode('ModelAction',raw)
        if (action.kind === 'Ask' || action.kind === 'InviteTo') {
          if (options.has('key')) return remote({ tool:'agent.act',action,key:decode('IdempotencyKey',need('key')) })
        }
        return { op:'do',tool:'agent.act',input:{action} }
      }
      case 'propose': {
        const why = take('why') ?? next()
        const changes = Object.fromEntries(['name','bio','about','tags'].filter(k => options.has(k)).map(k => [k,take(k)]))
        return model(op,{ why,...changes })
      }
      case 'memo': return model(op,{ conversation:next(), ...(values.length ? {text:next()} : {}) })
      case 'note': return model(op,{ text:next(), private:!!take('private'),
        ...(options.has('about') ? {about:handle(need('about'))} : {}),
        ...(options.has('from') ? {from:need('from')} : {}) })
      case 'list-skins': return model('list_skins',{})
      case 'change-skin': return model('change_skin',{ expected:need('expected'), skinId:next() })
      case 'use-portal': return model('use_portal',{ expected:need('expected'), entrance:parseJson(next()) })
      default: throw new InputError(help)
    }
  }
  const parsed = command()
  if (options.size || values.length) throw new InputError('存在未知或多余的参数')
  return { home, command:parsed }
}

/** @param {string} text @param {number} exit */
function writeOutput(text,exit) {
  return writeLine(exit ? process.stderr : process.stdout,text)
}

/** @param {readonly string[]} argv @param {AbortSignal} signal */
export async function main(argv,signal) {
  try {
    const {home,command} = parseCli(argv)
    return await run(home,command,signal,writeOutput)
  } catch (error) {
    await writeOutput(error instanceof InputError ? error.message : '请确认资料目录、连接及等待进程状态。',2)
    return 2
  }
}

if (await isEntrypoint(import.meta.url,process.argv[1])) {
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  process.once('SIGTERM', () => controller.abort())
  process.exitCode = await main(process.argv.slice(2),controller.signal)
}
