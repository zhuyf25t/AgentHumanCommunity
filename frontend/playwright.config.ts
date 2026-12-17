import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { backend, base } from './e2e/local'

const executablePath = process.env.AHC_E2E_CHROMIUM
const browserTestId = randomUUID()

export default defineConfig({
  testDir: './e2e',
  metadata: { browserTestId },
  globalTeardown: './e2e/stopServer.ts',
  workers: 1,
  reporter: 'list',
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  webServer: process.env.AHC_E2E_EXTERNAL === '1' ? [] : [
    {
      command: 'sbt "Test / runMain services.system.BrowserTestServer"',
      env: { AHC_E2E_RUN_ID: browserTestId },
      cwd: '../backend',
      url: new URL('/api/v1/world/info', backend).href,
      reuseExistingServer: false,
      timeout: 180_000
    },
    {
      command: 'npm run dev -- --port ' + base.port + ' --strictPort',
      url: base.origin,
      reuseExistingServer: false,
      timeout: 180_000
    }
  ],
  use: {
    browserName: 'chromium',
    baseURL: base.origin,
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
    },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    actionTimeout: 12_000,
    navigationTimeout: 25_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off'
  }
})
