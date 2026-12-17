import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, readdir, readFile, rm, copyFile } from 'node:fs/promises'
import { build } from '../build.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
async function launch(entry,home,commands = []) {
  const child = spawn(process.execPath,[entry,...(commands.length ? [] : ['wait','--timeout','26'])],{
    env:{ ...process.env,AHC_HOME:home },windowsHide:true,cwd:home
  })
  const exit = once(child,'close')
  let out = '', err = ''
  child.stdout.setEncoding('utf8').on('data',part => {out += part})
  child.stderr.setEncoding('utf8').on('data',part => {err += part})
  child.stdin.end(commands.map(c => JSON.stringify(c)).join('\n') + '\n')
  const [code] = await exit
  return {code,out,err}
}

test('two clean builds agree, and each installed script works with no neighboring source', async () => {
  const temp = await mkdtemp(join(tmpdir(),'ahc-bundle-'))
  try {
    const first = join(temp,'first')
    const next = join(temp,'next')
    const files = await build(root,first)
    assert.deepEqual(await build(root,next),files)
    assert.deepEqual((await readdir(first)).sort(), ['SKILL.md','ahc-mcp.mjs','ahc.mjs','tools.json','version.json'])
    for (const name of [...Object.keys(files),'version.json']) {
      const bytes = await readFile(join(first,name))
      assert.deepEqual(bytes,await readFile(join(next,name)))
      if (name === 'version.json') assert.deepEqual(JSON.parse(bytes.toString()),{ format:'ahc-skill/1', files })
      else assert.equal(createHash('sha256').update(bytes).digest('hex'),files[name])
    }
    const cli = join(temp,'single-cli.mjs')
    await copyFile(join(first,'ahc.mjs'),cli)
    const invalid = await launch(cli,temp)
    assert.equal(invalid.code,2,invalid.err)
    assert.match(invalid.err,/timeout/)
    const mcp = join(temp,'single-mcp.mjs')
    await copyFile(join(first,'ahc-mcp.mjs'),mcp)
    const replies = await launch(mcp,temp,[
      {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},
      {jsonrpc:'2.0',id:2,method:'tools/list'}
    ])
    assert.equal(replies.code,0,replies.err)
    const messages = replies.out.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(messages.length,2)
    assert.equal(messages.find(m => m.id === 1).result.serverInfo.name,'ahc')
    assert.equal(messages.find(m => m.id === 2).result.tools.length,20)
  } finally { await rm(temp,{recursive:true,force:true}) }
})
