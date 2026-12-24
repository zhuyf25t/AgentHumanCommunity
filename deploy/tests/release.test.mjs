// @ts-check
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, writeFile, readFile, rm, cp } from 'node:fs/promises'
import { checkSkill, checkBundle, checkLanCli, packageLan } from '../../scripts/release.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const run = promisify(execFile)

/** @param {import('node:test').TestContext} t */
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'ahc 试玩 '))
  t.after(() => rm(root, { recursive: true }))
  return root
}

/** @param {string} root */
async function skill(root) {
  await mkdir(root, { recursive: true })
  /** @type {Record<string,string>} */
  const files = {}
  for (const name of ['tools.json', 'ahc.mjs', 'ahc-mcp.mjs', 'SKILL.md']) {
    await writeFile(join(root, name), name)
    files[name] = createHash('sha256').update(name).digest('hex')
  }
  await writeFile(join(root, 'version.json'), JSON.stringify({ format: 'ahc-skill/1', files }))
}

test('skill digest and file list must match the final bytes', async t => {
  const dir = await scratch(t)
  await skill(dir)
  await checkSkill(dir)
  await writeFile(join(dir, 'ahc.mjs'), 'ahC.mjs')
  await assert.rejects(checkSkill(dir), /SHA-256/)
  await skill(dir)
  await writeFile(join(dir, '.env.local'), 'synthetic')
  await assert.rejects(checkSkill(dir))
})

test('portable ZIP and launchers preserve non-ASCII paths, arguments and exit status', async t => {
  const root = await scratch(t)
  const archive = join(root, 'lan.zip')
  const app = join(root, 'probe.jar')
  const opts = { cwd: root, windowsHide: true }
  await writeFile(join(root, 'Probe.java'), `
    public class Probe {
      public static void main(String[] args) {
        if (args.length == 1 && args[0].equals("--help")) {
          System.out.println("--port --reset");
          return;
        }
        if (args.length == 2 && args[1].equals("65536")) System.exit(1);
        System.out.println(String.join("|", args));
        System.exit(17);
      }
    }`)
  await run('javac', ['-encoding', 'utf-8', 'Probe.java'], opts)
  await run('jar', ['--create', '--file', app, '--main-class', 'Probe', 'Probe.class'], opts)
  await checkLanCli(app)
  await packageLan(app, archive)
  await assert.rejects(packageLan(app, archive), /replace/)
  await run('jar', ['--extract', '--file', archive], opts)
  assert.deepEqual(await readFile(join(root, 'ahc-lan/ahc-lan.jar')), await readFile(app))
  const win = process.platform === 'win32'
  const sh = win ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/sh.exe') : 'sh'
  const commands = win ? ['powershell.exe'] : []
  if (!win || existsSync(sh)) commands.push(sh)
  for (const command of commands) {
    const script = command === sh ? 'start.sh' : 'start.ps1'
    const flags = command === sh ? [] : ['-NoProfile', '-NonInteractive', '-File']
    const path = join(root, 'ahc-lan', script)
    await assert.rejects(run(command, [...flags, path, '--port', '8877', 'a b'], { cwd: repo, windowsHide: true }),
      { code: 17, stdout: /^--port\|8877\|a b\r?\n$/ })
    await cp(path, join(root, script))
    await assert.rejects(run(command, [...flags, join(root, script)], opts),
      { code: 1, stderr: /Extract the entire/ })
  }
})

test('JAR validation compares every LAN resource against the actual staged campus and skill', async t => {
  const root = await scratch(t)
  const dir = join(root, 'tree')
  const lan = join(dir, 'lan')
  const input = join(root, 'assets')
  await cp(join(repo, 'assets/staging'), join(input, 'staging'), { recursive: true })
  await cp(join(repo, 'assets/ready.json'), join(input, 'ready.json'))
  await cp(input, join(lan, 'assets'), { recursive: true })
  await skill(join(lan, 'skill'))
  await mkdir(join(lan, 'web'))
  await writeFile(join(lan, 'web/index.html'), '<main>probe</main>')
  await mkdir(join(dir, 'db/migration'), { recursive: true })
  for (const file of ['V1__baseline.sql', 'V2__simplify_community.sql', 'V3__simplify_circles.sql']) {
    await cp(join(repo, 'backend/src/main/resources', file), join(dir, 'db/migration', file))
  }
  await mkdir(join(dir, 'services/system'), { recursive: true })
  for (const name of ['Main', 'LanMain', 'Admin']) await writeFile(join(dir, 'services/system/' + name + '.class'), name)
  for (const platform of ['windows-x86_64', 'linux-x86_64', 'linux-arm_64', 'linux-x86_64-alpine_linux',
    'darwin-x86_64', 'darwin-arm_64']) await writeFile(join(dir, 'postgres-' + platform + '.txz'), platform)
  const app = join(root, 'bundle.jar')
  await run('jar', ['--create', '--file', app, '--main-class', 'services.system.LanMain', '-C', dir, '.'])
  const check = () => checkBundle(app, join(lan, 'skill'), join(lan, 'web'), input)
  await check()
  await writeFile(join(lan, 'web/index.html'), '<main>modified</main>')
  await assert.rejects(check(), /Changed JAR resource/)
  await writeFile(join(lan, 'web/debug.js.map'), 'source map')
  await assert.rejects(check(), /non-release file/)
})
