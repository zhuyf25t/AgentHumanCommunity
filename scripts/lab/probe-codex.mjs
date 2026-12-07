// 诊断：用测试台同样的参数启动 Codex + MCP，只让它调用一次 ahc_look，打印全部事件。
// 用法：node scripts/lab/probe-codex.mjs <AHC_HOME> [model] [effort]
import { Run, Agent, sleep } from './lib.mjs'

const [home, model = 'gpt-6-luna', effort = 'low'] = process.argv.slice(2)
const run = await new Run('probe').init()
const agent = new Agent(run, 'probe', home)
const t0 = Date.now()
const mcp = process.env.PROBE_NOMCP !== '1'
const done = agent.start({
  prompt: mcp ? '调用 ahc_look 工具一次，然后用一句话告诉我你在哪个坐标。不要做别的。' : '只回复两个字：好的',
  model, effort, mcp,
})
const timer = setTimeout(() => { console.log('timeout, killing'); agent.stop() }, 150000)
const code = await done
clearTimeout(timer)
await sleep(300)
console.log('exit', code, 'seconds', ((Date.now() - t0) / 1000).toFixed(1), 'usage', JSON.stringify(agent.usage))
