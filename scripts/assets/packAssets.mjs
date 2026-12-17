import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assets, campusDirectory, cli, ensure } from './files.mts'
import { publish, submitStored } from './publisher.mts'
import { buildRelease, loadBundle } from './verify.mts'

/** @param {string} campusRoot @param {string} root */
export async function packAssets(campusRoot, root) {
  await publish(await buildRelease(campusRoot),root,false)
}

/** @param {string} source @param {string} root */
export async function install(source, root) {
  await publish(await loadBundle(source),root,false)
}

/** @param {string} root */
export async function activate(root) {
  await submitStored(root)
}

/** @param {readonly string[]} args */
export async function main(args) {
  const { values } = parseArgs({ args: [...args], options: {
    campus: { type: 'string' }, install: { type: 'string' }, root: { type: 'string' },
    activate: { type: 'boolean', default: false }
  } })
  ensure(!(values.install && values.campus), '--install 与 --campus 不能并用')
  ensure(values.root || (!values.activate && values.campus), '安装或提交时须指定 --root')
  const root = values.root ? resolve(values.root) : assets
  const data = values.campus ? await buildRelease(campusDirectory(values.campus))
    : values.install ? await loadBundle(resolve(values.install)) : null
  ensure(data || values.activate, '用法 --campus thu 或 --install <交付根> --root <目标根> [--activate]')
  const { result, release } = data
    ? { result: await publish(data,root,values.activate), release: data.release }
    : await submitStored(root)
  console.log('资源包校验通过 ' + release)
  if (result === 'staged') console.log('离线包已就绪，未提交 ' + root)
  else if (result === 'submitted') console.log('已提交候选，请从运行实例核实是否生效 ' + root)
  else console.log('同一版本已生效，未提交新候选')
}

cli(import.meta.url,main)
