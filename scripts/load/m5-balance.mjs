// Run from a clean checkout with Node 24, a fresh local backend and its JVM PID.
// node scripts/load/m5-balance.mjs http://127.0.0.1:8080 1234 .scratch/trial
import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { summarize } from './m5-balance-summary.mjs';

const [origin, pidText, out] = process.argv.slice(2);
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(pidText ?? '', /^[1-9]\d*$/);
assert.ok(out, 'evidence directory required');
mkdirSync(out, { recursive: true });
const raw = join(out, 'observations.ndjson');
const output = openSync(raw, 'wx');
const homes = mkdtempSync(join(tmpdir(), 'ahc-m5-balance-'));
const duration = 900_000;
const seed = 19060;
const cli = fileURLToPath(new URL('../../agent-skill/ahc.mjs', import.meta.url));
const timing = new URL('./m5-wait-timing.mjs', import.meta.url).href;
const terrain = JSON.parse(readFileSync(new URL('../../assets/map/m0-auditorium.tmj', import.meta.url)));
const cells = terrain.layers.find(layer => layer.name === 'terrain').data;
const gids = new Set(terrain.tilesets[0].tiles.filter(tile => tile.properties.find(p => p.name === 'walkable').value)
  .map(tile => terrain.tilesets[0].firstgid + tile.id));
const runFile = promisify(execFile);
const circleIds = [];
const liveCircles = new Map();
const actors = [];
const trialTag = randomUUID().slice(0, 6);
let start, end, closing = false;
const faults = [];
function record(kind, fields = {}) {
  writeSync(output, JSON.stringify({ at: Date.now(), kind, ...fields }) + '\n');
}
function fault(message) { faults.push(message); record('fault', { message }); }
async function until(check, label, timeout = 10_000) {
  const limit = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > limit) throw Error(label);
    await delay(30);
  }
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function random(actor) {
  actor.rng = (Math.imul(actor.rng, 1664525) + 1013904223) >>> 0;
  return actor.rng / 4294967296;
}
async function api(a, path, body, label = path) {
  const before = Date.now();
  const res = await fetch(origin + '/api/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { ...(a.cookie && { Cookie: a.cookie }), 'X-AHC-CSRF': '1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (path === 'identity/register' && res.ok) a.cookie = res.headers.getSetCookie()[0].split(';')[0];
  const data = res.status === 204 ? {} : await res.json();
  record('http', { actor: a.role, path: label, status: res.status, ms: Date.now() - before,
    ...(body?.to && { to: body.to }), ...(path==='world/repel' && { target:body.target, avatar:res.ok ? data : undefined }),
    ...(path==='social/requests' && res.ok && { queued:data.queued }),
    ...(res.ok ? {} : { error: data }) });
  if (res.status >= 500) fault(a.role + ' server ' + res.status + ' ' + path);
  return { ok: res.ok, data, status: res.status };
}
function requireOK(reply, operation) {
  assert.ok(reply.ok, operation + ' ' + reply.status + ' ' + (reply.data.kind ?? ''));
  return reply.data;
}
function attach(a) {
  const ws = new WebSocket(origin.replace(/^http:/, 'ws:') + '/ws', { headers: { Cookie: a.cookie, Origin: origin } });
  a.ws = ws;
  ws.addEventListener('error', () => { if (!closing) fault('ws error ' + a.role); });
  ws.addEventListener('close', event => { if (!closing) fault('ws closed ' + a.role + ' ' + event.code); });
  ws.addEventListener('message', ({ data }) => {
    if (closing) return;
    const f = JSON.parse(data);
    const at = Date.now();
    if (f.kind === 'Welcome') { a.welcome = f; record('welcome', { actor: a.role, role: f.role }); }
    if (f.kind === 'Roster') { a.roster = f.avatars; a.lastRoster = at; }
    if (f.kind === 'Status') {
      a.self = f.self;
      a.statusAt = at;
      if (start && !closing && a.role.startsWith('H')) record('wireStatus', { actor: a.role, tile: f.self.avatar.tile,
        sent: a.pending?.sent, facing: f.self.avatar.facing, route: f.self.route, received: at });
      if (a.pending && f.self.avatar.facing === a.pending.dir &&
          (dist(f.self.avatar.tile, a.pending.from) === 0 || dist(f.self.avatar.tile, a.pending.to) === 0)) {
        record('walkReply', { actor: a.role, ...a.pending, ms: performance.now() - a.pending.mono, tile: f.self.avatar.tile });
        a.pending = null;
      }
    }
    if (f.kind === 'Correction' && !closing) {
      record('wireCorrection', { actor: a.role, tile:f.tile, received:at, sent:a.pending?.sent });
      if (a.pending) {
        record('walkCorrection', { actor: a.role, ...a.pending, tile: f.tile }); a.pending = null;
      }
    }
    const e = f.event?.event;
    if (f.kind === 'Relay' && e?.kind === 'CircleChanged') {
      const c = e.circle;
      if (c.creator === a.id) {
        liveCircles.set(c.id, c);
        record('circle', { id: c.id, phase: c.phase, members: c.members.length, memberIds: c.members, center: c.center });
      }
    }
    if (e?.kind === 'InvitationSent' && e.invitation.to === a.id) record('invited', { invitation: e.invitation });
    if (e?.kind === 'InvitationClosed' && e.invitation.to === a.id) record('closedInvite', { invitation: e.invitation, accepted: e.accepted });
  });
}
async function invokeCli(a, args) {
  const wait = args[0] === 'wait';
  const child = fork(cli, args, { silent: true, windowsHide: true, execArgv: wait ? ['--import', timing] : [],
    env: { ...process.env, AHC_HOME: a.home } });
  let stdout = '', stderr = '', delivered;
  const exchanges = [];
  child.on('message', value => { exchanges.push(value); });
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; delivered = Date.now(); });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const timer = setTimeout(() => child.kill(), 40_000);
  let code;
  try { code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }); }
  finally { clearTimeout(timer); }
  let rejected;
  if (code && args[0] !== 'pair') {
    try { rejected = JSON.parse(stdout); } catch { /* Some client failures have no response body. */ }
  }
  const error = code === 0 ? undefined : rejected?.kind ?? stderr.match(/Cooldown|RateLimited|NotEnoughMp|OutOfRange|Conflict|NotFound|Forbidden|Paused/i)?.[0] ?? 'CLI error';
  record('cli', { actor: a.role, command: args[0], code, error, eventSeq: a.currentEvent,
    ...(['say','answer','read','greet','body','memo'].includes(args[0]) && { target: args[1] }),
    ...(rejected?.until && { until: rejected.until }),
    ...(rejected?.retryAfterMs && { retryAfterMs: rejected.retryAfterMs }), ...(wait && { exchanges }) });
  return { code, error, rejected, stdout, wire: exchanges.at(-1), delivered };
}
async function runCli(a, args) {
  for (let attempt = 0; ; attempt++) {
    const r = await invokeCli(a, args);
    if (r.error === 'RateLimited' && attempt < 5 && Number.isFinite(r.rejected?.retryAfterMs)) {
      await delay(Math.max(1, r.rejected.retryAfterMs) + 100);
      continue;
    }
    if (r.code !== 0 && (r.code == null || !['answer','say','greet'].includes(args[0])))
      throw Error(a.role + ' ' + args[0] + ' exit ' + r.code + ' ' + r.error);
    return r;
  }
}

const spots = [[64,35],[65,35],[64,34],[63,35],[64,36],[65,34],[65,36],[63,34],
  [63,36],[66,35],[64,33],[66,34],[62,35],[63,33],[69,39]];
async function setup() {
  for (const [i, [x,y]] of spots.entries()) {
    const role = i < 8 ? 'H' + i : i < 14 ? 'A' + (i-8) : 'Observer';
    const a = { role, i, rng: seed + i * 7919, roster: [], handle: 'b' + trialTag + '_' + i, greeted: new Set() };
    actors.push(a);
    // The default public bucket permits ten initial registrations, then one every six seconds.
    if (i >= 9) await delay(6200);
    const registration = requireOK(await api(a, 'identity/register', {
      handle: a.handle, email: a.handle + '@example.invalid', password: randomUUID(),
    }), 'register');
    a.id = registration.account.id;
    attach(a);
    await until(() => a.self && a.welcome, 'wait for ' + role + ' Pilot');
    assert.equal(a.welcome.role, 'Pilot');
    requireOK(await api(a, 'world/teleport', { target: { x, y } }), 'place ' + role);
    record('player', { actor: role, id: a.id, handle: a.handle, initial: { x,y } });
  }
  for (const a of agents()) {
    await delay(6200);
    a.home = join(homes, a.role); mkdirSync(a.home);
    writeFileSync(join(a.home, 'profile.json'), JSON.stringify({ version: 1, items: [] }));
    const { code } = requireOK(await api(a, 'identity/pairing-code', {}), 'pairing-code');
    await runCli(a, ['pair', code, '--server', origin]);
    requireOK(await api(a, 'world/delegation', { delegation: 'Agent' }), 'delegation');
    await runCli(a, ['wait-gate', '--timeout', '12']);
  }
  await Promise.all(agents().map(a => runCli(a, ['body','crowd'])));
}
const humans = () => actors.slice(0,8);
const agents = () => actors.slice(8,14);
const center = { x: 64, y: 35 };
const dirs = [['N',0,-1],['S',0,1],['W',-1,0],['E',1,0]];
function walk(a) {
  if (a.pending) {
    if (performance.now() - a.pending.mono < 1200) return;
    record('walkMissing', { actor: a.role, ...a.pending }); a.pending = null;
  }
  const from = a.self.avatar.tile;
  const choices = dirs.map(([dir,dx,dy]) => ({ dir, to: { x: from.x+dx, y: from.y+dy } }))
    .filter(({to}) => dist(to, center) <= (a.i < 4 ? 3 : 5) && gids.has(cells[to.y * terrain.width + to.x]) &&
      !a.roster.some(v => v.accountId !== a.id && dist(v.tile, to) === 0));
  if (!choices.length) return;
  const choice = choices[Math.floor(random(a) * choices.length)];
  a.pending = { mono: performance.now(), sent: Date.now(), from, ...choice };
  a.ws.send(JSON.stringify({ kind: 'Walk', dir: choice.dir }));
  record('walk', { actor: a.role, ...a.pending });
}
async function agentLoop(a) {
  let digests = 0;
  while (Date.now() < end && !closing) {
    const { stdout, wire, delivered } = await runCli(a, ['wait', '--json']);
    const d = JSON.parse(stdout);
    assert.ok(wire, 'CLI wait transport timing missing');
    record('wait', { actor: a.role, ...wire, delivered, resumed: Date.now(), gap: d.gap, cursor: d.cursor,
      events: d.events.map(e => ({ ...e, type: e.event.kind })), me: d.view.me });
    if (Date.now() >= end || closing) break;
    if (d.gap) await runCli(a, ['look','--json']);
    for (const {seq,event} of d.events) {
      if (seq <= (a.handledSeq ?? 0)) continue;
      a.handledSeq = seq;
      a.currentEvent = seq;
      if (event.kind === 'Invited' && event.invite.kind === 'ToGroup') {
        await runCli(a, ['ask', '收到永久群邀请 ' + event.invite.target + '，请选择。', '加入', '婉拒']);
        continue;
      }
      if (d.view.me.cooldownSec > 0 && event.kind !== 'Hit') continue;
      if (event.kind === 'Invited' && ['Acquaint','ToCircle'].includes(event.invite.kind)) {
        const to = event.invite.kind === 'Acquaint' ? '@' + event.invite.from : event.invite.target;
        await runCli(a, ['answer', to, 'yes']);
      } else if (event.kind === 'Said' && event.place.kind === 'Dm' && event.line.via === 'Human') {
        await runCli(a, ['say', '@' + event.line.from, '收到，我们在大礼堂见。']);
        await runCli(a, ['read', event.ref]);
      } else if (event.kind === 'Digest') {
        await runCli(a, ['memo', event.ref, '--set', '大家在大礼堂附近散步。']);
        if (digests++ % 3 === 0) await runCli(a, ['say', event.ref, '我在圈里，稍后一起走。']);
      } else if (event.kind === 'Hit') {
        record('hit', { actor: a.role, by: event.by, hp: event.hp, knockedOut: event.knockedOut, cooldown: d.view.me.cooldownSec, tile: d.view.me.tile });
        if (event.knockedOut) {
          await runCli(a, ['greet', '@' + event.by]); // Observe the actual cooldown rejection.
          await runCli(a, ['body','crowd']);
        }
      }
    }
    a.currentEvent = undefined;
  }
}

async function inbox(a) {
  const inbox = requireOK(await api(a, 'social/requests'), 'inbox');
  for (const missed of inbox.missed) record('missed', { actor: a.role, missed });
  for (const inv of inbox.pending) {
    const s = inv.subject;
    if (a.role.startsWith('A') && s.kind !== 'ToGroup') continue; // Temporary invites belong to the real CLI.
    if (s.kind === 'Acquaint' || s.kind === 'Promote') {
      await api(a, 'social/friend/respond', { from: inv.from, subject: s, accept: true });
    } else if (s.kind === 'ToCircle') {
      await api(a, 'social/circle/respond', { circle: s.circle, accept: a.role !== 'Observer' });
    } else if (s.kind === 'ToGroup') {
      const accept = a.i % 4 !== 3;
      if (a.role.startsWith('A')) {
        const asks = requireOK(await api(a,'agent/asks'), 'owner asks');
        const ask = asks.find(q => q.question.includes(s.group.slice(0,8)));
        if (!ask) continue;
        requireOK(await api(a,'agent/asks/answer',{ask:ask.id, choice:accept ? 0 : 1}), 'owner choice');
      }
      const vote = await api(a, 'social/group/respond', { group: s.group, accept });
      record('vote', { actor: a.role, voter:a.id, group: s.group, accept, status: vote.status, via:'owner session' });
    }
  }
}
async function greet(a, target) {
  if (!target || a.greeted.has(target.id)) return;
  const r = await api(a, 'social/friend/acquaint', { to: target.id, key: randomUUID() });
  if (r.ok) a.greeted.add(target.id);
}
async function social(tick) {
  if (tick === 0 || tick === 405) {
    const owner = humans()[tick === 0 ? 0 : 4];
    const c = requireOK(await api(owner, 'social/circle/create', { name: '大礼堂散步' + tick, key: randomUUID() }), 'draw circle');
    circleIds.push(c); record('created', { id: c.id, owner: owner.role, center: c.center });
    if (tick === 0) await greet(humans()[0], humans()[1]);
  }
  if (tick === 300) {
    const sent = Date.now();
    const group = requireOK(await api(humans()[0], 'social/circle/save-as-group', { circle: circleIds[0].id, name: '礼堂散步群' }), 'save at minute five');
    record('ballot', { id: group.id, circle: circleIds[0].id, phase: group.phase, sent, scheduled:start+300_000,
      candidates: liveCircles.get(circleIds[0].id).members.filter(id=>id!==humans()[0].id) });
    record('group', { id: group.id, phase: group.phase.kind, owner: humans()[0].role });
  }
  if (tick % 10 === 2) await Promise.all(actors.map(inbox));
  if (tick % 24 === 6) {
    await Promise.all(humans().map(async a => {
      const visible = a.roster.map(v => actors.find(p => p.id === v.accountId))
        .filter(p => p && p !== a && p.role !== 'Observer' && !a.greeted.has(p.id)).sort((p,q) => p.i-q.i);
      const different = visible.filter(p => p.role.startsWith('A'));
      const peers = different.length ? different : visible;
      await greet(a, peers[Math.floor(random(a) * peers.length)]);
    }));
  }
  if (tick % 9 === 4) {
    const relations = await Promise.all(humans().map(async a => requireOK(await api(a, 'social/relations'), 'relations')));
    for (const [i, r] of relations.entries()) {
      const a = humans()[i];
      for (const f of r.friends) a.greeted.add(f.other);
      const special = i < 2 ? r.friends.find(f => f.other === humans()[1-i].id) : null;
      const friend = (tick < 90 && special) || r.friends[Math.floor(random(a) * r.friends.length)];
      if (friend) await api(a, 'chat/send', { conversation: friend.conversation, body: '走到礼堂了 ' + tick, key: randomUUID() }, 'chat/direct');
      if (i === 0 && special?.tier.kind === 'Temporary' && special.progress.mine >= 3 && special.progress.theirs >= 3 && !a.promoted) {
        a.promoted = (await api(a, 'social/friend/promote', { to: humans()[1].id })).ok;
      }
      if (i === 0 && special?.tier.kind === 'Permanent' && !a.proved) { a.proved = true; record('permanent', { from: a.role, to: 'H1' }); }
      const circle = r.circles.find(c => c.id === circleIds.at(-1)?.id);
      if (circle && (i + Math.floor(tick / 9)) % 3 === 0)
        await api(a, 'chat/send', { conversation: circle.conversation, body: '大家散步到哪儿了 ' + tick, key: randomUUID() }, 'chat/circle');
      for (const g of r.groups ?? []) if (i === 0 && a.groupPhase !== g.phase.kind) {
        a.groupPhase = g.phase.kind; record('group', { id: g.id, phase: g.phase.kind, members: g.members.length, memberIds:g.members });
      }
    }
  }
  // At three meetings multiple humans can repel the same nearby Agent, spaced two seconds apart.
  if ([100,102,104,106,108,110,490,492,494,496,498,500,780,782,784,786,788,790].includes(tick)) {
    const meeting = tick < 200 ? 0 : tick < 600 ? 1 : 2;
    const target = agents()[meeting];
    const close = humans().filter(a => a.roster.some(v => v.accountId === target.id && dist(v.tile, a.self.avatar.tile) <= 3));
    if (close.length) await api(close[(tick/2) % close.length], 'world/repel', { target: target.id });
  }
}
async function cpu() {
  const {stdout} = await runFile('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    '$p = Get-Process -Id ' + pidText + '; [pscustomobject]@{ seconds=$p.TotalProcessorTime.TotalSeconds; sampled=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); processStart=$p.StartTime.ToUniversalTime().Ticks.ToString(); logicalCores=[Environment]::ProcessorCount } | ConvertTo-Json -Compress'], {windowsHide:true});
  const sample = JSON.parse(stdout);
  assert.ok(Number.isFinite(sample.seconds));
  record('cpu', { ...sample, pid: Number(pidText) });
}
async function sampleCpu() {
  for (let at = start; at <= end && !closing; at += 30_000) {
    await delay(Math.max(0, at - Date.now()));
    if (!closing) await cpu();
  }
}
async function timetable() {
  for (let tick = 0; tick < duration / 1000; tick++) {
    await delay(Math.max(0, start + tick*1000 - Date.now()));
    if (closing) break;
    if (tick >= 4) humans().forEach(walk);
    if (tick % 5 === 0) {
      for (const a of actors) {
        const statusAgeMs = Date.now() - a.statusAt;
        const rules = a.welcome.info.rules;
        // The gateway suppresses identical movement snapshots while an idle player's MP regenerates.
        const mp = Math.min(rules.mpMax, a.self.mp + rules.mpRegenPerSec * statusAgeMs / 1000);
        const witnessed = actors.some(p=>p!==a && p.roster.some(v=>v.accountId===a.id) && Date.now()-p.lastRoster<2000);
        record('vitals', { actor: a.role, mp, lastStatusMp: a.self.mp, statusAgeMs, tile: a.self.avatar.tile, controller: a.self.avatar.controller.kind, witnessed,
          hp: a.self.avatar.controller.hp, cooldownUntil: a.self.socialCooldownUntil, rosterAgeMs: Date.now()-a.lastRoster });
      }
      for (const c of liveCircles.values()) {
        const present = actors.filter(a => c.members.includes(a.id) && dist(a.self.avatar.tile, c.center) <= actors[0].welcome.info.rules.circleRadius);
        record('circlePresence', { id: c.id, phase: c.phase.kind, present: present.length, members: c.members.length });
      }
    }
    await social(tick);
    if (tick % 60 === 0) console.log('minute', tick/60, 'faults', faults.length);
  }
  await delay(Math.max(0, end-Date.now()));
  record('windowEnd', { scheduledEnd: end, faults });
}
try {
  await setup();
  start = Date.now(); end = start + duration;
  record('window', { start, end, seed, protocol: '8 humans + 6 CLI Agents + 1 passive observer',
    rules: actors[0].welcome.info.rules, node: process.version });
  const agentRuns = agents().map(a => agentLoop(a).catch(e => { fault(String(e)); }));
  try { await Promise.all([timetable(), sampleCpu()]); } finally { closing = true; await Promise.allSettled(agentRuns); }
} catch (error) {
  fault(String(error)); console.error(String(error)); process.exitCode = 1;
} finally {
  closing = true;
  for (const a of actors) a.ws?.close();
  const resolvedHomes = realpathSync(homes);
  assert.equal(dirname(resolvedHomes), realpathSync(tmpdir()));
  assert.ok(basename(resolvedHomes).startsWith('ahc-m5-balance-'));
  rmSync(resolvedHomes, { recursive: true, force: true });
  closeSync(output);
  const summary = summarize(readFileSync(raw,'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)));
  writeFileSync(join(out,'summary.json'), JSON.stringify(summary,null,2) + '\n');
  console.log(JSON.stringify(summary.checks));
  if (!summary.checks.every(c => c.pass)) process.exitCode = 1;
}
