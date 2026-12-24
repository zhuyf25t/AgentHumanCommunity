import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { withFakeServer } from './fake-server.mjs'
import { assertCurrent, readSettings, saveBinding, safePath } from '../storage.mjs'
import { callAgent, prepareAction } from '../client.mjs'
import { buildRequest, decodeReply, loadManifest, manifest } from '../manifest.mjs'
import { parseTool, callTool } from '../modelTools.mjs'
import { project, checkOperations } from '../projection.mjs'
import { initMaterials } from '../disclosure.mjs'

const accountId = '12345678-0000-4000-8000-000000000001'
const conversation = '12345678-0000-4000-8000-000000000002'
const expected = '0'.repeat(32)
const entrance = { x:6, y:7 }
const view = { nearby:[],portals:[],circles:[],chats:[],invites:[] }
const status = { avatar:{ accountId,scene:'lab-a',tile:{x:3,y:4},facing:'S',controller:{kind:'Agent',hp:3} },mp:55 }
const gate = { presence:{ delegation:'Agent',revision:expected,worldPages:0 },blockers:[] }
const inputs = {
  'agent.act': prepareAction({kind:'Acquaint',to:'alice'}),
  'agent.history': { conversation,before:0,limit:20 },
  'agent.wait': { after:0,timeout:1 },
  'agent.proposal': { patch:{ about:{ after:'介绍' } },note:'理由' },
  'world.enter': { expected,zoneId:'lab' },
  'world.leave': { expected },
  'world.portal': { expected,entrance },
  'profile.card.skin': { expected:'student',skinId:'teacher' }
}
const signal = new AbortController().signal
const synthetic = 'test-only-binding'
async function withHome(routes,run) {
  const home = await mkdtemp(join(tmpdir(),'ahc-agents-'))
  try {
    await withFakeServer(routes,async server => {
      await saveBinding(home,{server,accountId,generation:'first',autoBody:'off'},synthetic)
      await initMaterials(home)
      await run(home)
    })
  } finally { await rm(home,{ recursive:true,force:true }) }
}

test('15 HTTP tools preserve operation, auth and business input locations', async () => {
  assert.equal(manifest.tools.length,15)
  assert.equal(manifest.tools.filter(t => t.gated).length,9)
  assert.equal(manifest.tools.filter(t => t.csrf).length,6)
  for (const {name,path,auth,csrf,method,input} of manifest.tools) {
    const arg = inputs[name] ?? {}
    const request = buildRequest({tool:name,...arg},manifest,'http://127.0.0.1:9000/prefix',synthetic)
    assert.equal(request.method,method)
    const url = new URL(request.url)
    assert.equal(url.pathname,'/prefix' + path)
    assert.equal(request.headers.get('Authorization'),auth === 'none' ? null : 'Bearer ' + synthetic)
    assert.equal(request.headers.get('X-AHC-CSRF'),csrf ? '1' : null)
    assert.equal(request.headers.get('X-AHC-Pilot'),null)
    if (input?.body) assert.deepEqual(await request.json(),arg)
    else if (input?.query)
      assert.deepEqual(Object.fromEntries(url.searchParams),Object.fromEntries(Object.entries(arg).map(([k,v])=>[k,String(v)])))
    else assert.equal(await request.text(),'')
  }
  for (const bad of [
    {tool:'agent.history',conversation,body:'extra'}, {tool:'world.enter',expected,zoneId:'lab',pilot:'lease'},
    {tool:'world.portal',expected,entrance,headers:{}}, {tool:'self.card',accountId}
  ]) assert.throws(() => buildRequest(bad,manifest,'http://localhost/',synthetic))
})

test('incompatible manifest refresh does not rewrite local cache and cannot grant access', async () => {
  let remote = manifest
  const requests = []
  await withHome(req => {
    requests.push(req)
    return Response.json(remote)
  },async home => {
    await loadManifest(home,true,signal)
    const path = join(home,'cache','tools.json')
    const saved = await readFile(path,'utf8')
    for (const corrupt of [
      m => { m.tools[0].path = '/elsewhere' }, m => { m.tools[0].gated = false },
      m => { m.tools.push({...m.tools[0],name:'agent.pair'}) }, m => { delete m.$defs.Tile.required }
    ]) {
      remote = structuredClone(manifest)
      corrupt(remote)
      await assert.rejects(loadManifest(home,true,signal))
      assert.equal(await readFile(path,'utf8'),saved)
      assert.equal(await loadManifest(home,false,signal),manifest)
    }
    assert.equal(requests.length,5)
    for (const req of requests) assert.equal(req.headers.get('Authorization'),null)
    await assertCurrent(home,(await readSettings(home)).generation)
  })
})

test('build rejects wider projections, dangling definitions and omitted required fields',async () => {
  const api = JSON.parse(await readFile(new URL('../../contract/openapi.json',import.meta.url),'utf8'))
  checkOperations(api,manifest)
  for (const corrupt of [
    m => m.$defs.Tile.required.pop(), m => { delete m.$defs.Tile.properties.y },
    m => { m.$defs.UsePortalRequest.properties.expected.$ref = '#/$defs/SceneId' },
    m => { m.$defs.ZoneCount.required.pop() },
    m => { m.$defs.BodyMode.oneOf.push({type:'object',properties:{kind:{const:'ReturnHome'}}}) },
    m => { m.$defs.ActRequest.properties.owner = {type:'string'} }
  ]) {
    const modified = structuredClone(manifest)
    corrupt(modified)
    assert.throws(() => checkOperations(api,modified))
    assert.throws(() => project(modified))
  }
})

test('HTTP status and typed output are checked for the requested operation', () => {
  const request = { tool:'world.portal', ...inputs['world.portal'] }
  assert.equal(decodeReply(request,200,status).ok,true)
  assert.equal(decodeReply(request,200,gate).ok,false)
  assert.equal(decodeReply(request,429,{kind:'RateLimited',retryAfterMs:100}).exit,11)
  assert.equal(decodeReply(request,401,{kind:'Unauthenticated'}).status,401)
  assert.equal(decodeReply(request,403,{kind:'Forbidden',reason:'humanOnly'}).reason,'humanOnly')
  assert.equal(decodeReply(request,423,{kind:'Paused',blockers:['HumanControl']}).exit,10)
  assert.equal(decodeReply(request,423,{kind:'Paused',blockers:[]}).exit,12)
  assert.equal(decodeReply(request,401,{kind:'Paused',blockers:['HumanControl']}).exit,12)
  assert.equal(decodeReply(request,429,{kind:'RateLimited',retryAfterMs:'120'}).exit,12)
  assert.equal(decodeReply({tool:'agent.look'},200,{...view,portals:undefined}).ok,false)
  const zone = { zoneId:'lab',name:'实验区',online:0,capacity:10,isOpen:true }
  const atlas = { sampledAt:'2026-12-17T01:02:03Z',revision:expected,mp:50,zones:[zone] }
  assert.equal(decodeReply({tool:'world.atlas'},200,atlas).ok,true)
  for (const bad of [{...zone,name:undefined},{...zone,isOpen:'true'},{...zone,isOpen:undefined}])
    assert.equal(decodeReply({tool:'world.atlas'},200,{...atlas,zones:[bad]}).ok,false)
})

test('portal shortcut, generic calls and scene writes send only trusted headers and never replay', async () => {
  const sent = []
  let reject = false
  await withHome(async request => {
    const path = new URL(request.url).pathname
    if (path.endsWith('/agent/tools')) return Response.json(manifest)
    sent.push({ path,headers:request.headers,body:await request.json() })
    if (reject) return new Response('unavailable',{status:503})
    return Response.json(path.endsWith('/portal') ? status : gate)
  },async home => {
    for (const [name,args] of [
      ['ahc_use_portal',{expected,entrance}],
      ['ahc_do',{tool:'world.portal',input:{expected,entrance}}],
      ['ahc_do',{tool:'world.enter',input:{expected,zoneId:'lab'}}],
      ['ahc_do',{tool:'world.leave',input:{expected}}]
    ]) {
      const replies = []
      await callTool(home,{},name,args,signal,async (text,error) => replies.push({text,error}))
      assert.equal(replies.length,1)
      assert.equal(replies[0].error,false,replies[0].text)
    }
    assert.equal(sent.length,4)
    for (const entry of sent) {
      assert.equal(entry.headers.get('Authorization'),'Bearer ' + synthetic)
      assert.equal(entry.headers.get('X-AHC-CSRF'),'1')
      assert.equal(entry.headers.get('X-AHC-Pilot'),null)
      assert.equal(entry.headers.get('Idempotency-Key'),null)
    }
    assert.deepEqual(sent[0].body,{expected,entrance})
    assert.deepEqual(sent[1].body,sent[0].body)
    reject = true
    const failed = await callAgent(home,{tool:'world.portal',expected,entrance},signal)
    assert.equal(failed.ok,false)
    assert.equal(sent.length,5)
  })
})

test('retries keep identical keys, disclosure prevents the next send and actions optionally wait',async () => {
  const actions = []
  await withHome(async request => {
    if (request.url.endsWith('/agent/tools')) return Response.json(manifest)
    actions.push({headers:request.headers,text:await request.text()})
    if (actions.length === 1) return new Response('retry',{status:503})
    return Response.json(view)
  },async home => {
    const args = {handle:'alice'}
    let waits = 0
    const watch = {take:async (_,signal,deliver) => { waits++; await deliver('新一批事件') }}
    const results = []
    const send = async (text,error) => results.push({text,error})
    await callTool(home,watch,'ahc_greet',{...args,then_wait:false},signal,send)
    assert.equal(results[0].error,false,results[0].text)
    assert.equal(actions.length,2)
    assert.equal(actions[0].text,actions[1].text)
    const greeting = JSON.parse(actions[0].text).action
    assert.ok(greeting.key)
    assert.deepEqual(greeting,{kind:'Acquaint',to:'alice',key:greeting.key})
    assert.equal(actions[0].headers.get('Idempotency-Key'),null)
    assert.equal(waits,0)
    await callTool(home,watch,'ahc_greet',args,signal,send)
    assert.equal(waits,1)
    assert.match(results[1].text,/新一批事件/)
    const secret = '今天天气很好'
    await writeFile(await safePath(home,'local','material.md'),secret)
    const command = parseTool('ahc_say',{to:'@alice',text:secret}).command
    const denied = await callAgent(home,command.request,signal)
    assert.equal(denied.exit,14)
    assert.equal(actions.length,3)
    const journal = await readFile(join(home,'journal.md'),'utf8')
    assert.ok(!journal.includes(synthetic) && !journal.includes(secret))
  })
})
