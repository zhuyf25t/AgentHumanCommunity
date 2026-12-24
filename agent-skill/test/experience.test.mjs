import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { listTools, parseTool } from '../modelTools.mjs'
import { serve } from '../ahc-mcp.mjs'
import { parseCli } from '../ahc.mjs'
import { proposalRequest } from '../commands.mjs'
import { parseJson } from '../validation.mjs'

const expected = 'a'.repeat(32)
const id = '12abcd34-2222-4222-8222-222222222222'
const entrance = { x:5, y:7 }
const tools = listTools()
const empty = {}
const examples = {
  ahc_wait:{ timeout:25 }, ahc_look:empty, ahc_say:{ to:'@human',text:'您好' },
  ahc_greet:{ handle:'alice' }, ahc_answer:{ to:'alice',accept:true },
  ahc_ask:{ question:'出发吗',options:['是','否'] },
  ahc_body:{ mode:'goto',expected,target:entrance }, ahc_use_portal:{ expected,entrance },
  ahc_read:{ conversation:id }, ahc_history:{ conversation:id,limit:20 }, ahc_memo:{conversation:id},
  ahc_gate:{timeout:0}, ahc_do:{ tool:'world.atlas' }, ahc_profile:empty,
  ahc_note:{ about:'alice',text:'拍照' }, ahc_block:{ handle:'alice',reason:'骚扰' },
  ahc_list_skins:empty, ahc_change_skin:{expected:'student',skinId:'teacher'},
  ahc_propose:{ about:'我在校园拍建筑',why:'增加个人介绍' }
}

test('the 19 schemas are closed and tools/call accepts the advertised examples', () => {
  assert.deepEqual(tools.map(t => t.name).sort(),Object.keys(examples).sort())
  const ajv = new Ajv({ strict:false })
  addFormats(ajv)
  for (const {name,inputSchema} of tools) {
    const validate = ajv.compile(inputSchema)
    const input = examples[name]
    assert.equal(validate(input),true,name + ' ' + JSON.stringify(validate.errors))
    assert.doesNotThrow(() => parseTool(name,input))
    const forged = { ...input, server:'http://localhost/' }
    assert.equal(validate(forged),false,name)
    assert.throws(() => parseTool(name,forged))
  }
  const generic = tools.find(t => t.name === 'ahc_do').inputSchema
  assert.equal(generic.oneOf.length,15)
  assert.equal(new Set(generic.oneOf.map(t => t.properties.tool.const)).size,15)
  assert.equal(JSON.stringify(tools).includes('X-AHC-Pilot'),false)
})

test('all body modes require original version and retain their own target', () => {
  for (const [mode,kind,props] of [
    ['idle','Idle',{}],['wander','Wander',{}],['crowd','SeekCrowd',{}],
    ['goto','GoTo',{target:entrance}],['stay','Stay',{circle:id}],['follow','Follow',{handle:'alice'}]
  ]) {
    const value = { mode, ...props, expected }
    const result = parseTool('ahc_body',{ ...value, then_wait:false })
    assert.equal(result.thenWait,false)
    assert.deepEqual(result.command.request.action,{ kind:'Body',mode:{kind,...props},expected })
    for (const bad of [{ mode,...props },{ ...value, expected:'old' },{ ...value, extra:true }])
      assert.throws(() => parseTool('ahc_body',bad))
  }
  assert.deepEqual(parseCli(['body','goto','5,7','--expected',expected]).command,
    parseTool('ahc_body',examples.ahc_body).command)
  assert.throws(() => parseCli(['wait','--timeout','26']))
  assert.throws(() => parseCli(['history',id,'--limit','21']))
  assert.throws(() => parseCli(['--home','a','--home','b','me']))
  assert.throws(() => parseCli(['me','--unknown','test']))
  assert.throws(() => parseCli(['body','idle']))
})

test('unknown target, private fields, malformed coordinates and duplicate JSON are refused', () => {
  for (const action of [
    {kind:'Promote',to:'alice'}, {kind:'Say',to:'@alice',text:'你好',key:id},
    {kind:'Answer',to:{kind:'ToGroup',group:id},accept:true},
    {kind:'Body',mode:{kind:'Idle'}}, {kind:'Ask',question:'去吗', options:['好',' 好 ']}
  ]) assert.throws(() => parseTool('ahc_do',{ tool:'agent.act',input:{action} }))
  for (const tool of ['self.card','setup','agent.wait'])
    assert.throws(() => parseTool('ahc_do',{tool,input:{after:1}}))
  for (const input of [
    { entrance }, { expected,entrance,destination:'other' }, { expected,entrance:{...entrance,x:1.5} },
    { expected,entrance:{x:'1',y:1} }, { expected,entrance:{x:1} }, { expected,entrance,then_wait:false }
  ]) {
    assert.throws(() => parseTool('ahc_use_portal',input))
    assert.throws(() => parseTool('ahc_do',{tool:'world.portal',input}))
  }
  assert.throws(() => parseJson('{"x":1,"\\u0078":2}'))
  assert.throws(() => parseJson('{"x":1.00000000000000001}'))
})

test('greetings only identify the peer, including CLI and generic actions', () => {
  const action = parseTool('ahc_greet',{handle:'alice'}).command.request.action
  assert.deepEqual(action,{kind:'Acquaint',to:'alice',key:action.key})
  assert.throws(() => parseCli(['greet','alice','你好']))
  for (const opening of [null,'','你好']) {
    assert.throws(() => parseTool('ahc_greet',{handle:'alice',opening}))
    assert.throws(() => parseTool('ahc_do',{tool:'agent.act',input:{action:{kind:'Acquaint',to:'alice',opening}}}))
  }
})

test('message code point bounds, explicit clearing and trusted proposal diffs', () => {
  const say = text => parseTool('ahc_say',{to:'@alice',text})
  for (const bad of [null,'','  ','😀'.repeat(501)]) assert.throws(() => say(bad))
  assert.equal(say('😀'.repeat(500)).command.request.action.text.length,1000)
  const current = {displayName:'甲',bio:'乙',tags:['摄影'],about:'原介绍'}
  for (const input of [
    { bio:'新简介',why:'更新' }, { about:'',why:'删除' }, { about:'校园摄影',why:'更准确' }
  ]) {
    parseTool('ahc_propose',input)
    parseTool('ahc_do',{tool:'agent.proposal',input})
    const {patch} = proposalRequest(input,current)
    if (!('about' in input)) assert.deepEqual(Object.keys(patch),['bio'])
    else assert.deepEqual(patch.about,{before:'原介绍',...(input.about ? {after:input.about} : {})})
  }
  assert.deepEqual(proposalRequest({ why:'增加',about:'介绍' },{...current,about:undefined}).patch,
    { about:{after:'介绍'} })
  for (const bad of [{why:'理由'},{why:'理由',about:null},{why:'理由',about:'   '},
    {why:'理由',tags:'摄影, 摄影'},{why:'理由',about:'介绍',before:'猜测'},{why:'理由',skinId:'a'}]) {
    assert.throws(() => parseTool('ahc_propose',bad))
    assert.throws(() => parseTool('ahc_do',{tool:'agent.proposal',input:bad}))
  }
})

test('line-based JSON-RPC tolerates malformed input, ignores notifications and reports invalid params', async () => {
  const home = await mkdtemp(join(tmpdir(),'ahc-mcp-'))
  const input = new PassThrough()
  const output = new PassThrough()
  const replies = []
  output.on('data',chunk => replies.push(JSON.parse(chunk.toString())))
  const done = serve(home,input,output,new AbortController().signal)
  input.write('\uFEFF{\n\n')
  for (const value of [
    {id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},
    {method:'notifications/initialized'}, {id:2,method:'ping'}, {id:3,method:'tools/list'},
    {id:4,method:'tools/call',params:{name:'ahc_body',arguments:{mode:'idle'}}},
    {id:5,method:'unknown'},{id:6,method:'tools/call',params:{name:'setup'}}
  ]) input.write(JSON.stringify({jsonrpc:'2.0',...value}) + '\n')
  input.end()
  try {
    await done
    assert.equal(replies.length,7)
    const lookup = id => replies.find(r => r.id === id)
    assert.equal(lookup(null).error.code,-32700)
    assert.equal(lookup(1).result.serverInfo.name,'ahc')
    assert.deepEqual(lookup(2).result,{})
    assert.equal(lookup(3).result.tools.length,19)
    assert.equal(lookup(4).error.code,-32602)
    assert.equal(lookup(5).error.code,-32601)
    assert.equal(lookup(6).error.code,-32602)
  } finally {
    await rm(home,{recursive:true,force:true})
  }
})
