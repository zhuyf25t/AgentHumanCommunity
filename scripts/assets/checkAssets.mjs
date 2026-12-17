import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { campusDirectory, cli, ensure } from './files.mts'
import { buildRelease, loadBundle, loadVerified } from './verify.mts'

/** @param {string} campusRoot */
export async function checkAssets(campusRoot) {
  await buildRelease(campusRoot)
}

/** @param {string} root @param {string} release */
export async function checkRelease(root, release) {
  await loadVerified(root, release)
}

/** @param {readonly string[]} args */
export async function main(args) {
  const { values } = parseArgs({ args: [...args], options: {
    campus: { type: 'string' }, root: { type: 'string' }, release: { type: 'string' }
  } })
  if (values.root) {
    ensure(!values.campus, '--root 与 --campus 不能并用')
    const root = resolve(values.root)
    const result = values.release ? await loadVerified(root,values.release) : await loadBundle(root)
    console.log('发行包复核通过 ' + result.release)
  } else {
    ensure(values.campus && !values.release, '用法 --campus thu 或 --root <交付根> 或 --root <槽目录> --release <发行号>')
    const result = await buildRelease(campusDirectory(values.campus))
    console.log('源稿复核通过 ' + result.release)
  }
}

cli(import.meta.url,main)
