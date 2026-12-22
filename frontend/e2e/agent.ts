import { expect, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { z } from 'zod/v3'
import { PairingCodeSchema } from '../src/apis/identity/objects/pairing/PairingCode'
import { AgentGateSchema } from '../src/apis/world/objects/control/AgentGate'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { submit } from './http'
import { backend } from './local'
import { waitForRole } from './players'

const envelope = z.object({
  seq: z.number().int().positive(), at: z.string().datetime(),
  event: z.object({
    kind: z.string(), handle: z.string().optional(), ask: z.string().optional(),
    outcome: z.object({ kind: z.string(), index: z.number().int().optional() }).optional()
  })
})

export const digest = z.object({
  epoch: z.string(), cursor: z.number().int().nonnegative(), gap: z.boolean(), events: z.array(envelope),
  view: z.object({ nearby: z.array(z.unknown()), circles: z.array(z.unknown()), chats: z.array(z.unknown()) })
})
export type Position = Pick<z.output<typeof digest>, 'epoch' | 'cursor'>

const cli = resolve(process.env.AHC_E2E_SKILL_ROOT ?? '../dist/skill', 'ahc.mjs')

class Tool {
  private readonly jobs = new Map<ChildProcess, Promise<void>>()
  constructor(private readonly home: string) {}

  async run(args: readonly string[], expectedExit = 0): Promise<string> {
    const env: NodeJS.ProcessEnv = { AHC_HOME: this.home, NO_PROXY: 'localhost,127.0.0.1' }
    for (const key of ['SystemRoot', 'PATH', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'HOME']) {
      const value = process.env[key]
      if (value) env[key] = value
    }
    const processHandle = spawn(process.execPath, [cli, '--home', this.home, ...args], {
      shell: false, windowsHide: true, timeout: 40_000, env, stdio: ['ignore', 'pipe', 'pipe']
    })
    const output: Buffer[] = []
    processHandle.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    processHandle.stderr.on('data', (chunk: Buffer) => output.push(chunk))
    const complete = new Promise<number | null>(resolve => {
      processHandle.once('error', () => resolve(null))
      processHandle.once('close', code => resolve(code))
    })
    this.jobs.set(processHandle, complete.then(() => { this.jobs.delete(processHandle) }))
    const code = await complete
    expect(code, '本机工具 ' + args[0] + ' 退出码').toBe(expectedExit)
    return Buffer.concat(output).toString('utf8').trim()
  }

  async stop() {
    for (const job of this.jobs.keys()) job.kill()
    await Promise.all(this.jobs.values())
  }

  async gate() {
    return AgentGateSchema.parse(parseStrictJson(await this.run(['gate', '--json'])))
  }

  async wait(timeout: number) {
    return digest.parse(parseStrictJson(await this.run(['wait', '--timeout', String(timeout), '--json'])))
  }

  // 仅使用本例临时目录中刚签发的身份。精确计时须在 HTTP 收齐时结束，不能计入 CLI 落盘和退出。
  async poll(position: Position, timeout: number) {
    const url = new URL('/api/v1/agent/wait', backend)
    url.search = new URLSearchParams({
      after: String(position.cursor), epoch: position.epoch, timeout: String(timeout)
    }).toString()
    const token = (await readFile(join(this.home, 'token'), 'utf8')).trim()
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout((timeout + 8) * 1000)
    })
    const bytes = await response.arrayBuffer()
    const received = Date.now()
    return { status: response.status, bytes, received }
  }

  async pending(position: Position) {
    // Agent 每秒只补充一次请求额度。先给等待者完成登记的时间。
    await setTimeout(1100)
    await expect.poll(async () => (await this.poll(position, 0)).status, {
      timeout: 8000, intervals: [1100]
    }).toBe(409)
  }
}

export type AgentTool = Tool

export async function withAgent(owner: Page, run: (agent: AgentTool) => Promise<void>) {
  // Windows 的 TEMP 可能是 8.3 短名（如 ADMINI~1）。本机工具会把 realpath 不同的资料目录当作联接点而拒绝，
  // 因此先换成规范长路径。
  const home = await realpath(await mkdtemp(join(tmpdir(), 'ahc-browser-')))
  const agent = new Tool(home)
  const pairing = await owner.context().newPage()
  try {
    await pairing.goto('/me/agent')
    await pairing.getByTestId('agent-generate').click()
    const code = PairingCodeSchema.parse((await pairing.getByTestId('agent-code').innerText()).trim())
    await agent.run(['pair', '--server', backend.origin, '--code', code])
    await pairing.close()
    expect((await agent.gate()).blockers).toContain('HumanControl')
    await submit(owner, 'SetDelegation', () => owner.getByTestId('delegation-toggle').click())
    await waitForRole(owner, 'Monitor')
    expect((await agent.gate()).blockers).toEqual([])
    await run(agent)
  } finally {
    await agent.stop()
    if (!pairing.isClosed()) await pairing.close()
    await rm(home, { force: true, recursive: true, maxRetries: 3 })
  }
}
