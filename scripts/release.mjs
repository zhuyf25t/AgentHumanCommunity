// @ts-check
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, constants, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { directory, ensure, exists, isObject, readJson, record, safePath } from './assets/files.mts'

const repo = fileURLToPath(new URL('../', import.meta.url))
const run = promisify(execFile)
const skillFiles = ['SKILL.md', 'ahc-mcp.mjs', 'ahc.mjs', 'tools.json']
const launchers = ['start.ps1', 'start.sh']
const deployment = ['backend.Dockerfile', 'compose.yaml', 'Caddyfile', 'operations.py',
  'release.sh', 'backup.sh', 'restore.sh']
const forbidden = /(^|\/)(\.env[^/]*|\.git|npc|node_modules|test-results|tests?|backups?|pgdata|active\.json)(\/|$)|\.(?:key|pem|p12|sql\.gz|dump|bak|log|map)$/i

/** @param {string} file */
async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** @param {string} path */
async function regular(path) {
  const stat = await lstat(path)
  ensure(stat.isFile() && stat.nlink === 1 && stat.size > 0, 'Expected nonempty regular file: ' + path)
}

/** @param {string} base @param {string} [prefix] @returns {Promise<string[]>} */
async function files(base, prefix = '') {
  const dir = await directory(join(base, prefix))
  const paths = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = safePath(prefix + entry.name)
    ensure(!forbidden.test(name), 'Private or non-release file: ' + name)
    if (entry.isDirectory()) paths.push(...await files(base, name + '/'))
    else {
      await regular(join(base, name))
      paths.push(name)
    }
  }
  return paths.sort()
}

/** @param {string[]} actual @param {string[]} expected @param {string} label */
function sameNames(actual, expected, label) {
  const names = new Set(expected)
  ensure(names.size === expected.length && names.size === actual.length &&
    new Set(actual).size === actual.length && actual.every(name => names.has(name)),
  'Unexpected, missing or duplicate file in ' + label)
}

/** @param {string} skill */
export async function checkSkill(skill) {
  sameNames(await files(skill), [...skillFiles, 'version.json'], 'skill')
  const value = record(await readJson(skill, 'version.json'), 'version.json', ['format', 'files'])
  ensure(value.format === 'ahc-skill/1', 'Unknown skill format')
  const hashes = record(value.files, 'version.files', skillFiles)
  for (const name of skillFiles) {
    ensure(hashes[name] === await digest(join(skill, name)), 'Incorrect SHA-256 for ' + name)
  }
}

/** @param {string} executable @param {string[]} args @param {string} cwd */
async function output(executable, args, cwd) {
  const result = await run(executable, args, {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024
  })
  return result.stdout
}

/** @param {string} archive */
async function members(archive) {
  await regular(archive)
  const names = (await output('jar', ['--list', '--file', resolve(archive)], repo)).split(/\r?\n/).filter(Boolean)
  const found = new Set()
  for (const name of names) {
    const path = name.replace(/\/$/, '')
    ensure(!/[\x00-\x1f\\:]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..'),
      'Unsafe archive member')
    ensure(!found.has(path), 'Duplicate archive member: ' + path)
    // EmbeddedPostgres is a runtime dependency whose Java package contains "/test/".
    ensure(!forbidden.test(path.replace(/^io\/zonky\/test(?=\/|$)/, 'io/zonky')), 'Forbidden archive member: ' + path)
    found.add(path)
  }
  return names.filter(name => !name.endsWith('/'))
}

/** @param {string} dir @param {string} archive @param {string[]} [paths] */
async function extract(dir, archive, paths = []) {
  await output('jar', ['--extract', '--file', resolve(archive), ...paths], dir)
}

/** @param {string} jar @param {string} skillDirectory @param {string} webDirectory @param {string} assetRoot */
export async function checkBundle(jar, skillDirectory, webDirectory, assetRoot) {
  await checkSkill(skillDirectory)
  await output(process.execPath, ['scripts/assets/checkAssets.mjs', '--root', resolve(assetRoot)], repo)
  const roots = { skill: skillDirectory, web: webDirectory, assets: assetRoot }
  const expected = new Map()
  for (const [kind, dir] of Object.entries(roots)) {
    for (const path of await files(dir)) {
      if (kind === 'web') {
        ensure(path === 'index.html' || /^static\/[A-Za-z0-9._-]+\.(css|js|png|svg|woff2?)$/.test(path),
          'Unexpected web file: ' + path)
      }
      if (kind === 'assets') ensure(path === 'ready.json' || path.startsWith('staging/'), 'Unexpected asset: ' + path)
      expected.set('lan/' + kind + '/' + path, join(dir, path))
    }
  }

  const migrations = ['V1__baseline.sql', 'V2__simplify_community.sql', 'V3__simplify_circles.sql']
  const entries = await members(jar)
  sameNames(entries.filter(name => name.startsWith('lan/')), [...expected.keys()], 'JAR /lan')
  for (const required of [
    'lan/web/index.html', 'lan/assets/staging/ATTRIBUTION.md', 'lan/assets/ready.json',
    ...migrations.map(file => 'db/migration/' + file), 'META-INF/MANIFEST.MF',
    ...['LanMain', 'Main', 'Admin'].map(name => 'services/system/' + name + '.class'),
    ...['darwin-x86_64', 'darwin-arm_64', 'windows-x86_64', 'linux-x86_64',
      'linux-arm_64', 'linux-x86_64-alpine_linux'].map(name => 'postgres-' + name + '.txz')
  ]) ensure(entries.includes(required), 'Missing JAR entry: ' + required)
  ensure(!migrations.some(file => entries.includes(file)) && !entries.some(path => /^services\/.*Spec[$.]/.test(path)),
    'Misplaced baseline or test class in JAR')
  const check = await mkdtemp(join(tmpdir(), 'ahc-bundle-'))
  try {
    await extract(check, jar, ['META-INF/MANIFEST.MF', 'db/migration/', 'lan/'])
    const manifest = await readFile(join(check, 'META-INF/MANIFEST.MF'), 'utf8')
    ensure(/^Main-Class: services\.system\.LanMain\r?$/m.test(manifest), 'LAN entry point is missing')
    for (const file of migrations) {
      ensure(await digest(join(check, 'db/migration', file)) ===
        await digest(join(repo, 'backend/src/main/resources', file)), 'Changed migration: ' + file)
    }
    for (const [name, source] of expected) {
      ensure(await digest(source) === await digest(join(check, name)), 'Changed JAR resource: ' + name)
    }
  } finally {
    await rm(check, { recursive: true })
  }
}

/** @param {string} src @param {string} dst */
async function copy(src, dst) {
  await regular(src)
  await mkdir(dirname(dst), { recursive: true })
  await copyFile(src, dst, constants.COPYFILE_EXCL)
}

/** @param {string} jar @param {string} outputZip */
export async function packageLan(jar, outputZip) {
  const target = resolve(outputZip)
  ensure(!await exists(target), 'Refusing to replace existing ZIP')
  const scratch = await mkdtemp(join(tmpdir(), 'ahc-zip-'))
  const root = join(scratch, 'ahc-lan')
  try {
    await copy(jar, join(root, 'ahc-lan.jar'))
    for (const name of launchers) await copy(join(repo, 'scripts', name), join(root, name))
    await copy(join(repo, 'docs/LAN-PLAY.md'), join(root, 'LAN-PLAY.md'))
    await copy(join(repo, 'LICENSE'), join(root, 'LICENSE'))
    const archive = join(scratch, 'lan.zip')
    await output('jar', ['--create', '--no-manifest', '--no-compress', '--file', archive, 'ahc-lan'], scratch)
    const names = await files(root)
    sameNames(await members(archive), names.map(name => 'ahc-lan/' + name), 'LAN ZIP')
    const unpacked = join(scratch, 'verify')
    await mkdir(unpacked)
    await extract(unpacked, archive)
    for (const name of names) {
      ensure(await digest(join(root, name)) === await digest(join(unpacked, 'ahc-lan', name)),
        'Corrupt LAN ZIP entry: ' + name)
    }
    await copy(archive, target)
  } finally {
    await rm(scratch, { recursive: true })
  }
}

/** Validate the real application entry point without starting a world or reusing a user's save.
 * @param {string} jar */
export async function checkLanCli(jar) {
  const home = await mkdtemp(join(tmpdir(), 'ahc-cli-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|JAVA_HOME|LANG|LC_ALL)$/i.test(name)))
  const args = ['-Duser.home=' + home, '-jar', resolve(jar)]
  const options = { cwd: home, env, windowsHide: true, timeout: 30000 }
  try {
    const help = await run('java', [...args, '--help'], options)
    ensure(help.stdout.includes('--port') && help.stdout.includes('--reset'), 'Invalid LAN help output')
    let refused = false
    try {
      await run('java', [...args, '--port', '65536'], options)
    } catch (error) {
      if (!isObject(error) || error.code !== 1) throw error
      refused = true
    }
    ensure(refused, 'LanMain returned success for an invalid port')
    ensure(!await exists(join(home, '.ahc-tp-lan')), 'LAN argument validation created a save directory')
  } finally {
    await rm(home, { recursive: true })
  }
}

/** @param {string} backendTarget @returns {Promise<string[]>} */
async function assembledJars(backendTarget) {
  const result = []
  for (const item of await readdir(backendTarget, { withFileTypes: true })) {
    const path = join(backendTarget, item.name)
    if (item.isDirectory()) result.push(...await assembledJars(path))
    else if (item.name === 'ahc-lan.jar') result.push(path)
  }
  return result
}

/** This function runs from the Git source snapshot, including the verification module.
 * @param {string} sha @param {string} out */
export async function buildSnapshot(sha, out) {
  const { verify, runStep } = await import('./verify.mjs')
  await verify({ load: true })
  const skill = join(repo, 'dist/skill')
  const assets = join(repo, 'dist/assets')
  const backend = join(repo, 'backend')
  const target = join(backend, 'target')
  ensure(!await exists(skill) && !await exists(assets) && !(await assembledJars(target)).length,
    'Verification left release inputs behind')
  await runStep(repo, process.execPath, ['agent-skill/build.mjs', 'dist/skill'])
  await checkSkill(skill)
  await runStep(repo, process.execPath, ['scripts/assets/packAssets.mjs', '--campus', 'thu', '--root', 'dist/assets'])
  await runStep(repo, process.execPath, ['scripts/assets/checkAssets.mjs', '--root', 'dist/assets'])
  await runStep(backend, 'sbt', ['assembly'])
  const jars = await assembledJars(target)
  const jar = jars[0]
  ensure(jars.length === 1 && jar, 'Expected exactly one assembled ahc-lan.jar')
  await checkBundle(jar, skill, join(repo, 'frontend/dist'), assets)
  await checkLanCli(jar)
  const server = join(out, 'ahc-lan.jar')
  await mkdir(out)
  await writeFile(join(out, 'COMMIT'), sha + '\n', { flag: 'wx' })
  await copy(jar, server)
  await packageLan(server, join(out, 'ahc-lan.zip'))
  for (const name of ['LICENSE', 'docs/RUNBOOK.md', ...deployment.map(path => 'deploy/' + path)]) {
    await copy(join(repo, name), join(out, name))
  }
  for (const path of await files(assets)) await copy(join(assets, path), join(out, 'default-assets', path))
  const lines = []
  for (const name of await files(out)) lines.push(await digest(join(out, name)) + '  ' + name + '\n')
  await writeFile(join(out, 'SHA256SUMS'), lines.join(''), { flag: 'wx' })
}

export async function release() {
  const git = (/** @type {string[]} */ args) => output('git', args, repo)
  const sha = (await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
  ensure(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha), 'Missing full Git commit ID')
  ensure(!(await git(['rev-parse', '--show-prefix'])).trim(), 'Run from the project Git repository')
  ensure(!(await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])), 'Commit or remove local changes first')
  const tree = (await git(['ls-tree', '-r', '-z', sha])).split('\0').filter(Boolean)
  for (const line of tree) {
    ensure(/^100(?:644|755) blob /.test(line), 'Only regular files are allowed in the release source')
    const path = line.slice(line.indexOf('\t') + 1)
    ensure(!/(^|\/)(\.env[^/]*|node_modules|dist|target|release|pgdata)(\/|$)|\.(key|pem|dump)$/i.test(path),
      'Unsafe file in Git snapshot: ' + path)
  }
  const releases = join(repo, 'release')
  await mkdir(releases, { recursive: true })
  await directory(releases)
  const destination = join(releases, sha)
  ensure(!await exists(destination), 'Release already exists for commit ' + sha)
  const scratch = await mkdtemp(join(releases, '.build-'))
  const src = await mkdtemp(join(tmpdir(), 'ahc-source-'))
  try {
    const snapshot = join(scratch, 'src.zip')
    await git(['archive', '--format=zip', '--output=' + snapshot, sha])
    await extract(src, snapshot)
    /** @type {typeof import('./release.mjs')} */
    const builder = await import(pathToFileURL(join(src, 'scripts/release.mjs')).href)
    const out = join(scratch, 'bundle')
    await builder.buildSnapshot(sha, out)
    const checksum = await digest(join(out, 'SHA256SUMS'))
    ensure(!await exists(destination), 'Refusing to replace a concurrent release')
    await rename(out, destination)
    console.log(destination + '\nSHA256SUMS  ' + checksum)
    return destination
  } finally {
    await rm(src, { recursive: true })
    await rm(scratch, { recursive: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  release().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Release failed')
    process.exitCode = 1
  })
}
