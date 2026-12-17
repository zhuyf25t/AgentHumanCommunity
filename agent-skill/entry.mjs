import { realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/** @param {string} moduleUrl @param {string} [path] */
export async function isEntrypoint(moduleUrl,path) {
  if (!path) return false
  try {
    const [a,b] = await Promise.all([realpath(fileURLToPath(moduleUrl)),realpath(path)])
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
  } catch { return false }
}

/** @param {NodeJS.WritableStream} output @param {string} text @return {Promise<void>} */
export function writeLine(output,text) {
  return new Promise((resolve,reject) => {
    output.write(text + '\n', error => error ? reject(error) : resolve())
  })
}
