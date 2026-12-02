import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const run = resolve(process.argv[2] ?? "");
const read = file => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const lines = file => readFileSync(file, "utf8").split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
const accountOf = row => row.accountId ?? row.account;
const samePose = (a, b) => a && b && a.statusSeq === b.statusSeq && accountOf(a) === accountOf(b) &&
  a.tile?.x === b.tile?.x && a.tile?.y === b.tile?.y && a.facing === b.facing;
const stats = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  const quantile = part => n ? sorted[Math.ceil(part * n) - 1] : null;
  return { count: n, min: sorted[0] ?? null, p50: quantile(.5), p95: quantile(.95), max: sorted.at(-1) ?? null,
    negative: sorted.filter(value => value < 0).length };
};
const group = (rows, selector) => Map.groupBy(rows, selector);

function align(name) {
  const folder = join(run, name);
  const raw = name === "C-smoke" ? null : read(join(folder, "evidence/a6-wasd-frames.json"));
  const browser = lines(join(folder, "evidence/a6-chromium-trace.jsonl"));
  const pages = lines(join(folder, "evidence/a6-page-trace.jsonl"));
  const jvm = lines(join(folder, "jvm-trace.jsonl"));
  const usesVite = name === "A" || name === "B";
  const viteFile = join(folder, "vite-trace.jsonl");
  const vite = usesVite ? lines(viteFile) : [];
  const active = group(browser.filter(row => row.event === "walk-send"), row => row.socket);
  const byBrowser = group(browser.filter(row => row.event === "status-recv"), row => row.socket);
  const byJvm = group(jvm.filter(row => row.event === "status"), row => row.acceptHash);
  const jvmStreamErrors = jvm.filter(row => row.event === "probe-stream-error");
  const jvmStreamErrorsByDigest = group(jvmStreamErrors, row => row.acceptHash);
  const byVite = group(vite.filter(row => row.event === "status-write"), row => row.connKey);
  const viteObserverErrors = vite.filter(row => row.event === "observer-error");
  const viteObserverErrorsByKey = group(viteObserverErrors, row => row.connKey);
  const byPage = group(pages.filter(row => row.event === "status-handled"), row => accountOf(row) + "/" + row.connKey);
  const usedPages = new Set();
  const failures = [];
  const connections = [];
  const joined = [];
  if (jvm.filter(row => row.event === "probe-end" && row.incomplete === false).length !== 1) failures.push("Missing complete JVM probe trailer");
  if (jvmStreamErrors.some(row => !row.acceptHash)) failures.push("Unattributed JVM stream error");
  if (viteObserverErrors.some(row => !row.connKey)) failures.push("Unattributed Vite observer error");
  if (!usesVite && existsSync(viteFile)) failures.push("Direct package stage generated a Vite trace");
  const accounts = new Set([...active.values()].flatMap(rows => rows.map(accountOf)));
  if (accounts.size !== (raw ? 10 : 1)) failures.push("Unexpected number of accounts with measured Walk");

  for (const [socket, walks] of active) {
    const account = accountOf(walks[0]);
    const open = browser.find(row => row.socket === socket && row.event === "ws-open");
    const seen = byBrowser.get(socket) ?? [];
    const written = byJvm.get(open?.acceptHash) ?? [];
    const forwarded = usesVite ? byVite.get(open?.connKey) ?? [] : null;
    if (!open?.acceptHash || !jvm.some(row => row.event === "ws-open" && row.acceptHash === open.acceptHash)) {
      failures.push(socket + ": JVM handshake digest does not join");
    }
    if (open?.acceptHash && jvmStreamErrorsByDigest.has(open.acceptHash)) {
      failures.push(socket + ": JVM probe reported an error on the measured stream");
    }
    if (usesVite && (!open?.connKey || !vite.some(row => row.event === "upgrade" &&
      row.connKey === open.connKey && row.acceptHash === open.acceptHash))) {
      failures.push(socket + ": Vite request/response digests do not join");
    }
    if (usesVite && open?.connKey && viteObserverErrorsByKey.has(open.connKey)) {
      failures.push(socket + ": Vite probe reported an error on the measured stream");
    }
    const handlers = [...byPage.entries()].filter(([id, statuses]) => !usedPages.has(id) &&
      accountOf(statuses[0]) === account && seen.length > 0 && statuses.length > 0 &&
      statuses.slice(0, Math.min(seen.length, statuses.length)).every((row, index) => samePose(row, seen[index])));
    const handled = handlers.length === 1 ? handlers[0][1] : [];
    if (handlers.length === 1) usedPages.add(handlers[0][0]);
    else failures.push(socket + ": page connection is not a unique account and pose sequence");
    const components = [seen, written, handled, ...(forwarded ? [forwarded] : [])];
    if (components.some(rows => rows.length !== seen.length) || seen.length === 0) {
      failures.push(socket + ": Status count differs across measurement boundaries");
    }
    if (components.some(rows => rows.some((row, index) => row.statusSeq !== index + 1))) {
      failures.push(socket + ": Status ordinals are not complete from 1");
    }
    const firstWalk = walks[0].monoMs;
    const lastWalk = walks.at(-1).monoMs;
    let matching = 0;
    for (const [index, received] of seen.entries()) {
      const server = written[index];
      const page = handled[index];
      const proxy = forwarded?.[index];
      if (![server, page, ...(forwarded ? [proxy] : [])].every(row => samePose(received, row))) continue;
      matching++;
      if (received.monoMs < firstWalk) continue;
      joined.push({ account, socket, statusSeq: received.statusSeq, tile: received.tile, facing: received.facing,
        jvmSubmit: server.wallMs, jvmComplete: server.writeCompletedWallMs, viteWrite: proxy?.wallMs ?? null,
        chromiumRecv: received.wallMs, pageHandled: page.wallMs, pageHandlerMs: page.handlerMs,
        duringWalks: received.monoMs <= lastWalk });
    }
    if (matching !== seen.length) failures.push(socket + ": ordered Status pose/identity coverage is incomplete");
    connections.push({ account, socket, connKey: open?.connKey ?? null, acceptHash: open?.acceptHash ?? null,
      walks: walks.length, jvmStatuses: written.length, viteStatuses: forwarded?.length ?? null,
      chromiumStatuses: seen.length, pageStatuses: handled.length, matched: matching });
  }
  const measured = joined.filter(row => row.duringWalks);
  if (!measured.length) failures.push("No joint Status observations inside held-Walk windows");
  const timings = {
    jvmSubmitToWriteCompletion: stats(measured.map(row => row.jvmComplete - row.jvmSubmit)),
    jvmSubmitToViteWrite: usesVite ? stats(measured.map(row => row.viteWrite - row.jvmSubmit)) : null,
    jvmCompletionToViteWrite: usesVite ? stats(measured.map(row => row.viteWrite - row.jvmComplete)) : null,
    viteWriteToChromiumReceive: usesVite ? stats(measured.map(row => row.chromiumRecv - row.viteWrite)) : null,
    jvmSubmitToChromiumReceive: stats(measured.map(row => row.chromiumRecv - row.jvmSubmit)),
    jvmCompletionToChromiumReceive: stats(measured.map(row => row.chromiumRecv - row.jvmComplete)),
    chromiumReceiveToPageHandled: stats(measured.map(row => row.pageHandled - row.chromiumRecv)),
    pageSynchronousHandler: stats(measured.map(row => row.pageHandlerMs)),
  };
  const s = raw?.summary;
  if (s && (s.players.length !== 10 || s.players.some(player => player.heldRunMs < 60_000))) failures.push("Incomplete ten-player 60-second held-key load");
  const acceptance = s ? {
    walkCount: s.walkCount,
    movementAttempts: s.movementAttempts,
    confirmedMovements: s.confirmedMovements,
    coverage: s.confirmedMovements / s.movementAttempts,
    missingReplies: s.missingReplies,
    confirmedTerrainRejections: s.confirmedTerrainRejections,
    unexplainedCorrections: s.unexplainedCorrections,
    expectedTerminalMatches: raw.results.filter(player => player.final?.x === player.intended.x && player.final?.y === player.intended.y).length,
    firstStatusP95: s.timings.p95,
    acknowledgementP95: s.acknowledgementTimings.p95,
    rejectionP95: s.rejectionTimings.p95,
    allConfirmationP95: s.allConfirmationTimings.p95,
    originalAcknowledgementP95: s.originalAcknowledgementTimings.p95,
    originalMissingReplies: s.originalMissingReplies,
    minHeldMs: Math.min(...s.players.map(player => player.heldRunMs)),
  } : null;
  writeFileSync(join(folder, "joint-status.jsonl"), joined.map(row => JSON.stringify(row)).join("\n") + "\n");
  return { stage: name, usesVite, accounts: accounts.size, coverageErrors: failures, connections, jvmStreamErrors, viteObserverErrors,
    measuredStatusCount: measured.length,
    result: read(join(folder, "result.json")), acceptance, timings };
}

const available = ["A", "B", "C", "C-smoke"].filter(stage => existsSync(join(run, stage)));
const stages = available.map(name => {
  try { return align(name); }
  catch (error) { return { stage: name, coverageErrors: [error.message] }; }
});
const a = stages.find(stage => stage.stage === "A");
const b = stages.find(stage => stage.stage === "B");
const comparable = a?.acceptance && b?.acceptance && !a.coverageErrors.length && !b.coverageErrors.length &&
  Number.isFinite(a.acceptance.acknowledgementP95) && Number.isFinite(b.acceptance.acknowledgementP95);
const delta = comparable ? b.acceptance.acknowledgementP95 - a.acceptance.acknowledgementP95 : null;
const result = {
  comparison: delta === null ? null : {
    baselineAckP95Ms: a.acceptance.acknowledgementP95, candidateAckP95Ms: b.acceptance.acknowledgementP95,
    candidateMinusBaselineMs: delta, differenceThresholdMs: 50, candidateRegressesByMoreThan50Ms: delta > 50,
  },
  timingNotes: [
    "Only Status in each active socket's first-to-last measured Walk window are used for segmentation.",
    "The Java timing describes the actual write submission and completion carrying the frame's final byte.",
    "CDP wall time comes from its handshake clock anchor. Page time comes from performance.timeOrigin plus now after the synchronous product handler. Negative cross-clock differences are retained.",
    "Joined Status sequences do not introduce a request ID or prove which Walk caused a periodic Status.",
  ],
  stages,
};
writeFileSync(join(run, "alignment.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ comparison: result.comparison,
  stages: stages.map(({stage,coverageErrors,measuredStatusCount,acceptance}) => ({stage,coverageErrors,measuredStatusCount,acceptance})) }));
if (!stages.length || stages.some(stage => stage.coverageErrors.length) || (a && b && delta === null)) process.exitCode = 2;
