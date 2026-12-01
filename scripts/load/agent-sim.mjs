#!/usr/bin/env node
// 043 acceptance only. The human browser owns registration, pairing codes, delegation and world pages.
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns';
import { closeSync, openSync, writeSync } from 'node:fs';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const BASE = 'http://localhost:5173';
const DURATION_MS = 60_000;
const COVER_LIMIT_MS = 300_000;
const MOVE_EVERY_MS = 5_000;
const WAIT_SEC = 25;
const ROWS = { S1: 49, S2: 54, S3: 59 };
const ERROR_KINDS = new Set([
  'Unauthenticated', 'Forbidden', 'NotFound', 'Invalid', 'OutOfRange',
  'NotEnoughMp', 'Cooldown', 'Conflict', 'RateLimited', 'Paused',
]);
const BLOCKERS = new Set(['NoWorldPage', 'AgentOffline', 'HumanControl']);
const SAFE_REASONS = new Set([
  'observePending', 'notInWorld', 'humanOnly', 'agentOnly', 'csrf',
  'blocked', 'outOfView', 'noPath', 'tooFar', 'invalidPairingCode',
]);
const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT']);
const nowIso = () => new Date().toISOString();

class Failure extends Error {}

function check(condition, code) {
  if (!condition) throw new Failure(code);
}

function loopback(value) {
  check(/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/?$/.test(value), 'invalid_loopback_origin');
  try {
    return new URL(value);
  } catch {
    throw new Failure('invalid_loopback_origin');
  }
}

function lookupLoopback(host, options, callback) {
  lookup(host, { all: true }, (error, records) => {
    const addresses = records?.filter(({ address, family }) =>
      (address === '127.0.0.1' || address === '::1') && (!options.family || family === options.family));
    if (error || !addresses?.length) callback(new Failure('loopback_lookup_failed'));
    else if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

function createActorFactory(url, evidence) {
  let sequence = 0;

  return function actor(role) {
    let token;
    let pairAttempted = false;

    async function send(action, { method = 'GET', path, body, wait = 0, target, ack, slot } = {}) {
      const sequenceId = ++sequence;
      const startedAtMs = Date.now();
      const start = performance.now();
      const row = {
        role, action, sequence: sequenceId, request: { method, path },
        ...(target ? { target } : {}), ...(slot !== undefined ? { slot } : {}),
        ...(action === 'observe' ? { wait, ack } : {}),
        startedAt: new Date(startedAtMs).toISOString(), startedAtMs,
      };
      evidence({ type: 'request-start', ...row });
      let status = null;
      let data;
      let error;
      try {
        const serialized = body === undefined ? undefined : JSON.stringify(body);
        const headers = { Host: url.host, Accept: 'application/json' };
        if (serialized !== undefined) {
          headers['Content-Type'] = 'application/json';
          headers['Content-Length'] = Buffer.byteLength(serialized);
          headers['X-AHC-CSRF'] = '1';
        }
        if (token) headers.Authorization = 'Bearer ' + token;
        const timeout = AbortSignal.timeout(wait * 1000 + 10_000);
        const response = await new Promise((resolve, reject) => {
          // Use the local Vite listener's address family and accept only loopback DNS results.
          const outbound = request({
            hostname: url.hostname, lookup: lookupLoopback, port: url.port || 80, method, path, headers, signal: timeout,
          }, resolve);
          outbound.on('error', reject);
          outbound.end(serialized);
        });
        status = response.statusCode;
        if (status >= 300 && status < 400) {
          response.resume();
          throw new Failure('redirect_response');
        }
        let payload = '';
        response.setEncoding('utf8');
        for await (const chunk of response) {
          payload += chunk;
          check(payload.length <= 1_000_000, 'response_too_large');
        }
        let json;
        try {
          json = JSON.parse(payload);
        } catch {
          throw new Failure('invalid_response_json');
        }
        if (status < 200 || status >= 300) {
          data = projectError(json);
        } else if (action === 'pair') {
          check(typeof json?.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(json.token), 'invalid_pair_response');
          token = json.token;
          data = {};
        } else {
          data = projectSuccess(action, json);
        }
      } catch (failure) {
        if (failure instanceof Failure) error = failure.message;
        else if (failure?.code === 'ABORT_ERR' || failure?.name === 'AbortError') error = 'request_timeout';
        else error = TRANSIENT_CODES.has(failure?.code) ? failure.code : 'request_transport_failure';
      }
      const result = {
        ...row, ok: error === undefined, status, finishedAt: nowIso(),
        durationMs: Number((performance.now() - start).toFixed(3)), data, error,
      };
      evidence({ type: 'request-finish', ...result });
      return result;
    }

    return {
      pair(code) {
        check(!pairAttempted, 'pair_already_attempted');
        check(typeof code === 'string' && /^[A-Z2-9]{8}$/.test(code), 'invalid_pair_code_shape');
        pairAttempted = true;
        return send('pair', { method: 'POST', path: '/api/v1/identity/agent/pair', body: { code } });
      },
      gate() {
        check(token, 'pair_required');
        return send('gate', { path: '/api/v1/agent/gate' });
      },
      observe(wait = 0, ack) {
        check(token, 'pair_required');
        check(wait === 0 || wait === WAIT_SEC, 'invalid_observe_wait');
        check(ack === undefined || (Number.isSafeInteger(ack) && ack >= 0), 'invalid_observe_ack');
        const path = '/api/v1/agent/observe?wait=' + wait + (ack === undefined ? '' : '&ack=' + ack);
        return send('observe', { path, wait, ack });
      },
      moveTo(target, slot) {
        check(token, 'pair_required');
        check(Number.isSafeInteger(target?.x) && Number.isSafeInteger(target?.y) &&
          target.x >= 0 && target.x < 100 && target.y >= 0 && target.y < 75, 'invalid_move_target');
        const tile = { x: target.x, y: target.y };
        return send('moveTo', { method: 'POST', path: '/api/v1/world/move-to', body: { target: tile }, target: tile, slot });
      },
      chatSend(conversation = randomUUID()) {
        check(role === 'S0' && token, 'pair_required');
        check(typeof conversation === 'string' &&
          /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(conversation), 'invalid_conversation');
        return send('chatSend', {
          method: 'POST', path: '/api/v1/chat/send',
          body: { conversation, body: 'M4 S0 presence check.', key: randomUUID() },
        });
      },
    };
  };
}

function timeField(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) ? value : undefined;
}

function blockers(value) {
  check(Array.isArray(value) && value.every(item => BLOCKERS.has(item)), 'unrecognized_gate_blocker');
  return value;
}

function projectError(json) {
  check(ERROR_KINDS.has(json?.kind), 'unrecognized_command_error');
  return {
    kind: json.kind,
    ...(json.kind === 'Paused' ? { blockers: blockers(json.blockers) } : {}),
    ...(SAFE_REASONS.has(json.reason) ? { reason: json.reason } : {}),
    ...(Number.isSafeInteger(json.retryAfterMs) ? { retryAfterMs: json.retryAfterMs } : {}),
    ...(timeField(json.until) ? { until: json.until } : {}),
  };
}

function projectSuccess(action, json) {
  if (action === 'gate') {
    const value = json?.presence;
    const browserGraceUntil = timeField(value?.browserGraceUntil);
    const agentLastSeen = timeField(value?.agentLastSeen);
    check((value?.delegation === 'Agent' || value?.delegation === 'Human') &&
      Number.isSafeInteger(value.worldPages) && value.worldPages >= 0 &&
      (value.browserGraceUntil == null || browserGraceUntil) &&
      (value.agentLastSeen == null || agentLastSeen), 'invalid_gate_response');
    return {
      blockers: blockers(json.blockers),
      presence: {
        delegation: value.delegation, worldPages: value.worldPages,
        ...(browserGraceUntil ? { browserGraceUntil } : {}),
        ...(agentLastSeen ? { agentLastSeen } : {}),
      },
    };
  }
  if (action === 'observe') {
    const avatar = json?.self?.avatar;
    const { x, y } = avatar?.tile ?? {};
    const controller = avatar?.controller;
    check(Number.isInteger(x) && Number.isInteger(y) &&
      (controller?.kind === 'Human' || (controller?.kind === 'Agent' && Number.isFinite(controller.hp))),
    'invalid_observe_avatar');
    const events = {};
    for (const name of ['players', 'circles', 'invitations', 'inbox', 'encounters']) {
      check(Array.isArray(json[name]), 'invalid_observe_events');
      events[name] = json[name].length;
    }
    let lastEncounter;
    for (const encounter of json.encounters) {
      check(Number.isSafeInteger(encounter?.seq) && encounter.seq >= 0, 'invalid_encounter_sequence');
      lastEncounter = Math.max(lastEncounter ?? 0, encounter.seq);
    }
    return {
      self: { avatar: { tile: { x, y }, controller: { kind: controller.kind, hp: controller.hp } } },
      events, lastEncounter,
    };
  }
  if (action === 'moveTo') {
    check(Number.isSafeInteger(json?.steps) && json.steps >= 0 && timeField(json?.arriveAt), 'invalid_move_ticket');
    return { steps: json.steps, arriveAt: json.arriveAt };
  }
  return {};
}

function requireHttp200(result) {
  check(result.ok && result.status === 200, result.role + '_' + result.action + '_failed');
  return result.data;
}

function presence(actor) {
  const s0 = actor('S0');
  return command => {
    switch (command.action) {
      case 'pair': return s0.pair(command.code);
      case 'gate': return s0.gate();
      case 'observe': return s0.observe(command.wait, command.ack);
      case 'moveTo': return s0.moveTo(command.target);
      case 'chatSend': return s0.chatSend(command.conversation);
      default: throw new Failure('invalid_presence_action');
    }
  };
}

function load(actor, evidence) {
  const actors = Object.keys(ROWS).map(role => ({ role, client: actor(role), rows: [], faults: [] }));
  let pairing;
  let preparation;
  let run;
  let closed = false;

  function track(agent, result) {
    agent.rows.push(result);
    if (!result.ok || result.status !== 200) agent.faults.push(result.action + '_failed');
    return result;
  }

  function collect(results, defaultError) {
    const roles = [];
    const failures = [];
    for (const result of results) {
      if (result.status === 'fulfilled') roles.push(result.value);
      else failures.push(result.reason instanceof Failure ? result.reason.message : defaultError);
    }
    return { ok: failures.length === 0, data: { roles, failures } };
  }

  async function pair(codes) {
    const provided = Object.keys(codes ?? {});
    check(provided.length === 3 && actors.every(({ role }) => typeof codes[role] === 'string' && /^[A-Z2-9]{8}$/.test(codes[role])) &&
      new Set(Object.values(codes)).size === 3, 'invalid_load_pair_codes');
    const results = await Promise.allSettled(actors.map(async agent => {
      requireHttp200(track(agent, await agent.client.pair(codes[agent.role])));
      return { role: agent.role };
    }));
    return collect(results, 'load_pairing_failure');
  }

  async function prepare() {
    check(pairing && (await pairing).ok, 'load_pairing_required');
    const results = await Promise.allSettled(actors.map(async agent => {
      const { client, role } = agent;
      const gate = requireHttp200(track(agent, await client.gate()));
      check(gate.blockers.length === 0 && gate.presence.delegation === 'Agent' &&
        gate.presence.worldPages > 0, role + '_gate_not_open');
      const observation = requireHttp200(track(agent, await client.observe()));
      const { tile, controller } = observation.self.avatar;
      check(tile.x === 61 && tile.y === ROWS[role] && controller.kind === 'Agent', role + '_invalid_load_start_position');
      agent.ack = observation.lastEncounter;
      evidence({ type: 'load-ready', role, at: nowIso(), gate, tile });
      return { role, gate, tile };
    }));
    return collect(results, 'load_preparation_failure');
  }

  async function observe(agent, clock) {
    while (Date.now() < clock.until()) {
      const result = track(agent, await agent.client.observe(WAIT_SEC, agent.ack));
      if (!result.ok || result.status !== 200) return;
      agent.ack = result.data.lastEncounter ?? agent.ack;
    }
  }

  async function move(agent, clock) {
    for (let slot = 0; clock.startAtMs + slot * MOVE_EVERY_MS < clock.until(); slot++) {
      const scheduledAtMs = clock.startAtMs + slot * MOVE_EVERY_MS;
      try {
        await delay(Math.max(0, scheduledAtMs - Date.now()), undefined, { signal: clock.stopSignal });
      } catch (error) {
        if (error?.name === 'AbortError') return;
        throw error;
      }
      if (Date.now() >= clock.until()) return;
      if (Date.now() >= scheduledAtMs + MOVE_EVERY_MS) {
        evidence({ type: 'move-slot-missed', role: agent.role, slot, scheduledAtMs, at: nowIso() });
        agent.faults.push('move_slot_missed');
        continue;
      }
      const target = { x: slot % 2 === 0 ? 67 : 61, y: ROWS[agent.role] };
      const result = track(agent, await agent.client.moveTo(target, slot));
      if (!result.ok || result.status !== 200) return;
      if (result.data.steps < 1) agent.faults.push('move_did_not_advance');
    }
  }

  function launch(startAtMs, coverM2) {
    const plannedEndMs = startAtMs + (coverM2 ? COVER_LIMIT_MS : DURATION_MS);
    const stop = new AbortController();
    let endedAtMs = plannedEndMs;
    const clock = { startAtMs, until: () => endedAtMs, stopSignal: stop.signal };
    const done = (async () => {
      await delay(Math.max(0, startAtMs - Date.now()));
      evidence({ type: 'load-window-start', startAtMs, plannedEndMs, observedAt: nowIso(), coverM2 });
      const workers = await Promise.allSettled(actors.flatMap(agent => [observe(agent, clock), move(agent, clock)]));
      const expectedMoves = Math.max(0, Math.ceil((endedAtMs - startAtMs) / MOVE_EVERY_MS));
      const roles = actors.map(({ role, rows, faults }) => {
        const moves = rows.filter(row => row.action === 'moveTo');
        const polls = rows.filter(row => row.action === 'observe' && row.wait === WAIT_SEC);
        const counts = {};
        for (const row of rows) {
          const status = row.status ?? 'noResponse';
          counts[status] = (counts[status] ?? 0) + 1;
        }
        const validMoves = moves.filter(row => row.ok && row.status === 200 && row.data.steps > 0).length;
        const slotSequence = moves.every((row, index) => row.slot === index);
        const pollingCovered = polls[0]?.startedAtMs < startAtMs + MOVE_EVERY_MS &&
          Date.parse(polls.at(-1).finishedAt) >= endedAtMs;
        return { role, counts, faults, validMoves, longPolls: polls.length,
          firstPollAt: polls[0]?.startedAt, lastPollFinishedAt: polls.at(-1)?.finishedAt,
          complete: faults.length === 0 && validMoves === expectedMoves && slotSequence && pollingCovered };
      });
      const ok = endedAtMs - startAtMs >= DURATION_MS && roles.every(role => role.complete) &&
        workers.every(worker => worker.status === 'fulfilled');
      const data = { startAtMs, endedAtMs, expectedMoves, roles, workerFailures: workers.filter(w => w.status === 'rejected').length };
      evidence({ type: 'load-window-result', at: nowIso(), ok, ...data });
      return { ok, data };
    })();

    return {
      startAtMs, plannedEndMs, done,
      end() {
        if (coverM2) {
          endedAtMs = Math.min(endedAtMs, Date.now());
          stop.abort();
        }
      },
    };
  }

  return {
    async dispatch(command) {
      switch (command.action) {
        case 'pair':
          check(!pairing, 'load_pairing_already_attempted');
          pairing = pair(command.codes);
          return pairing;
        case 'prepare':
          check(!preparation, 'load_already_prepared');
          if (command.codes !== undefined) {
            check(!pairing, 'load_pairing_already_attempted');
            pairing = pair(command.codes);
          }
          preparation = prepare();
          return preparation;
        case 'start': {
          check(!run && preparation, 'load_not_prepared_or_already_started');
          check((await preparation).ok && !run && !closed, 'load_not_prepared_or_already_started');
          const startAtMs = command.startAtMs ?? Date.now() + 1000;
          check(Number.isSafeInteger(startAtMs) && startAtMs >= Date.now() &&
            startAtMs <= Date.now() + 30_000, 'invalid_load_start_time');
          check(command.coverM2 === undefined || typeof command.coverM2 === 'boolean', 'invalid_cover_mode');
          run = launch(startAtMs, command.coverM2 === true);
          return { ok: true, data: { startAtMs, plannedEndMs: run.plannedEndMs } };
        }
        case 'stop':
        case 'result':
          check(run, 'load_not_started');
          if (command.action === 'stop') run.end();
          return run.done;
        default: throw new Failure('invalid_load_action');
      }
    },
    close() {
      closed = true;
      run?.end();
      return run?.done;
    },
  };
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: {
      scenario: { type: 'string' }, 'base-url': { type: 'string', default: BASE }, evidence: { type: 'string' },
    } }));
  } catch {
    throw new Failure('invalid_arguments');
  }
  const isLoad = values.scenario === 'm4-043-load';
  check(isLoad || values.scenario === 'm4-043-presence', 'invalid_scenario');
  check(!isLoad || values.evidence, 'load_evidence_required');
  const url = loopback(values['base-url']);
  let file;
  if (values.evidence) {
    try {
      file = openSync(values.evidence, 'wx');
    } catch {
      throw new Failure('cannot_create_evidence');
    }
  }
  const evidence = row => {
    if (file !== undefined) writeSync(file, JSON.stringify(row) + '\n');
  };
  const actor = createActorFactory(url, evidence);
  const workload = isLoad ? load(actor, evidence) : undefined;
  const dispatch = isLoad ? workload.dispatch : presence(actor);
  const inflight = new Set();
  evidence({
    type: 'settings', at: nowIso(), scenario: values.scenario, origin: url.origin,
    roles: isLoad ? Object.keys(ROWS) : ['S0'], observeWaitSec: WAIT_SEC,
    ...(isLoad ? { durationMs: DURATION_MS, coverLimitMs: COVER_LIMIT_MS, moveEveryMs: MOVE_EVERY_MS, rows: ROWS } : {}),
    expectedServerLimits: 'default; simulator does not configure service limits',
  });
  try {
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      let input;
      try { input = JSON.parse(line); } catch { /* Report the safe IPC error below. */ }
      const id = Number.isSafeInteger(input?.id) ? input.id : null;
      const reply = async () => {
        try {
          check(id !== null && typeof input.action === 'string', 'invalid_ipc_command');
          check(inflight.size <= 6, 'too_many_pending_commands');
          const result = await dispatch(input);
          if (isLoad && !result.ok) process.exitCode = 1;
          process.stdout.write(JSON.stringify({ id, ...result }) + '\n');
        } catch (error) {
          if (isLoad) process.exitCode = 1;
          const reason = error instanceof Failure ? error.message : 'simulator_failure';
          const result = { id, ok: false, status: null, error: reason };
          evidence({ type: 'ipc-error', at: nowIso(), ...result });
          process.stdout.write(JSON.stringify(result) + '\n');
        }
      };
      const pending = reply();
      inflight.add(pending);
      void pending.then(() => inflight.delete(pending));
    }
  } finally {
    const outcome = await workload?.close();
    if (outcome && !outcome.ok) process.exitCode = 1;
    await Promise.allSettled(inflight);
    if (file !== undefined) closeSync(file);
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write('agent-sim: ' + (error instanceof Failure ? error.message : 'simulator_failure') + '\n');
  process.exitCode = 1;
}
