import type { FullConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { z } from 'zod/v3'

// Playwright tears down the webServer processes after this hook. Wait for the
// Scala Resource finalizers first, including PostgreSQL and the test data root.
export default async function stopServer(config: FullConfig) {
  if (process.env.AHC_E2E_EXTERNAL === '1') return
  if (!config.configFile) throw new Error('缺少浏览器测试配置路径')
  const id = z.string().uuid().parse(config.metadata.browserTestId)
  const base = resolve(dirname(config.configFile), '../backend/target', 'browser-' + id)
  await writeFile(base + '.stop', '', { flag: 'wx' })
  const deadline = performance.now() + 60_000
  while (!existsSync(base + '.closed')) {
    if (performance.now() >= deadline) throw new Error('测试服务器尚未确认数据库退出')
    await setTimeout(100)
  }
  await unlink(base + '.stop')
  await unlink(base + '.closed')
  console.log('已确认测试数据库和临时目录释放')
}
