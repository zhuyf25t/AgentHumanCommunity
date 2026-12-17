import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { renderCharacters } from './characters.mts'
import { atomic, campusDirectory, cli, readJson } from './files.mts'

/** @param {unknown} source */
export function buildCharacters(source) {
  return renderCharacters(source)
}

/** @param {readonly string[]} args */
export async function main(args) {
  const { values } = parseArgs({ args: [...args], options: { campus: { type: 'string' } } })
  const campus = campusDirectory(values.campus)
  const source = await readJson(campus, 'characters/characters.source.json')
  const { indexText, png } = buildCharacters(source)
  const root = join(campus, 'characters')
  await atomic(join(root, 'characters.png'), png)
  await atomic(join(root, 'characters.json'), indexText)
  console.log('已生成角色图集和索引 ' + root)
}

cli(import.meta.url, main)
