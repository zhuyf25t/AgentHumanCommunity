// Record only the public commands and results of the synthetic player, never pairing data.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [command, ...args] = process.argv.slice(2);
const commands = new Set(['body', 'wait', 'greet', 'say', 'ask', 'look', 'wait-gate']);
if (!commands.has(command)) throw new Error('Unsupported measurement command');
const stage = process.env.AHC_055_MODEL_STAGE;
if (!stage) throw new Error('Set AHC_055_MODEL_STAGE to the human fixture output directory');
const config = JSON.parse(readFileSync(join(stage, 'player.json'), 'utf8'));
function record(event) {
  appendFileSync(join(stage, 'model-cli.jsonl'), JSON.stringify({...event, at: Date.now()}) + '\n');
}
record({phase: 'invoke', command, args});
const run = spawnSync(process.execPath, [config.cli, command, ...args], {
  env: {...process.env, AHC_HOME: config.home}, encoding: 'utf8', timeout: 40000, windowsHide: true,
});
record({phase: 'returned', command, args, code: run.status, stdout: run.stdout, stderr: run.stderr});
process.stdout.write(run.stdout || '');
process.stderr.write(run.stderr || '');
process.exitCode = run.status ?? 1;
