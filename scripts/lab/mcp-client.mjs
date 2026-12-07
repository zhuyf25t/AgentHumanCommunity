// 最小的 MCP stdio 客户端：启动 ahc-mcp.mjs，按 JSON-RPC 调用工具。实验台用它做「脚本 Agent」，
// 不需要大模型就能测反射层、基础设施时延与多 Agent 互动。
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

export class McpClient {
  constructor(home, { log } = {}) {
    this.home = home; this.next = 1; this.pending = new Map()
    this.proc = spawn(process.execPath, [join(home, 'ahc-mcp.mjs')], {
      cwd: home, env: { ...process.env, AHC_HOME: home, ...(log ? { AHC_MCP_LOG: log } : {}) },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    createInterface({ input: this.proc.stdout }).on('line', line => {
      let msg; try { msg = JSON.parse(line) } catch { return }
      const p = this.pending.get(msg.id)
      if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result) }
    })
  }
  request(method, params) {
    const id = this.next++
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }
  async init() {
    await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ahc-lab', version: '1' } })
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    return this
  }
  async call(name, args = {}) {
    const r = await this.request('tools/call', { name, arguments: args })
    return { text: r.content?.map(c => c.text).join('\n') ?? '', isError: !!r.isError }
  }
  close() { this.proc.stdin.end(); this.proc.kill() }
}
