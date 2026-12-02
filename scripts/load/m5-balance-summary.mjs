function distribution(values) {
  const sorted = [...values].sort((a,b) => a-b);
  const quantile = q => sorted.length ? Number(sorted[Math.ceil(q*sorted.length)-1].toFixed(3)) : null;
  return { count: sorted.length, min: sorted[0] ?? null, p10: quantile(.1), p50: quantile(.5), p95: quantile(.95), max: sorted.at(-1) ?? null };
}
export function summarize(rows) {
  const window = rows.find(r => r.kind === 'window');
  const during = rows.filter(r => window && r.at >= window.start && r.at <= window.end);
  const of = kind => during.filter(r => r.kind === kind);
  const walks = distribution(of('walkReply').map(r => r.ms));
  const waits = of('wait');
  const waking = waits.flatMap(w => {
    if (!w.events.length) return [];
    const first = Math.min(...w.events.map(e => Date.parse(e.at)));
    // A pre-existing event means the request observed a backlog, not a sleeping waiter.
    if (first <= w.start || first > w.end) return [];
    return [{ transport: w.end-first, stdout: w.delivered-first }];
  });
  const wake = distribution(waking.map(r => r.transport));
  const wakeToCliStdout = distribution(waking.map(r => r.stdout));
  const actors = rows.filter(r => r.kind === 'player').map(r => r.actor);
  const vitals = of('vitals');
  const http = of('http');
  const cli = of('cli');
  const failures = [...http.filter(r => r.status >= 400).map(r => r.error?.kind ?? String(r.status)),
    ...cli.filter(r => r.code !== 0).map(r => r.error)];
  const counts = values => Object.fromEntries([...new Set(values)].map(v => [v, values.filter(x => x === v).length]));
  const unique = invitations => new Map(invitations.map(i => [JSON.stringify([i.from,i.to,i.subject,i.expiresAt]), i]));
  const issued = unique(of('invited').map(r => r.invitation));
  const missed = unique(of('missed').map(r => r.missed.invitation));
  const greetings = http.filter(h => h.path === 'social/friend/acquaint');
  const acceptedGreetings = unique(of('closedInvite').filter(r => r.accepted && r.invitation.subject.kind === 'Acquaint').map(r => r.invitation));
  const circles = of('created').map(c => {
    const phases = of('circle').filter(r => r.id === c.id);
    const forming = phases.find(r => r.phase.kind === 'Forming');
    const settled = phases.find(r => r.phase.kind === 'Settled');
    const sampled = of('circlePresence').filter(r => r.id===c.id && r.phase==='Forming');
    const ready = sampled.find(r => r.present >= window.rules.settleQuorum);
    return { id: c.id, owner: c.owner, formingAt: forming?.at, settledAt: settled?.at, formingMs: settled && forming ? settled.at-forming.at : null,
      firstQuorumMs: ready && forming ? ready.at-forming.at : null, formingOccupancy: distribution(sampled.map(r=>r.present)),
      rosterAtSettle: settled?.members ?? null, result: phases.at(-1)?.phase.kind };
  });
  const cpu = rows.filter(r => r.kind === 'cpu');
  const cores = [];
  for (let i=1;i<cpu.length;i++) cores.push((cpu[i].seconds-cpu[i-1].seconds)*1000/(cpu[i].at-cpu[i-1].at));
  const hits = of('hit');
  const summary = {
    start: window?.start, end: window?.end, rules: window?.rules, faults: rows.filter(r => r.kind === 'fault').map(r => r.message),
    actors, actorMp: Object.fromEntries(actors.map(actor => [actor, distribution(vitals.filter(r => r.actor === actor).map(r => r.mp))])),
    walks, walksSent: of('walk').length, corrections: of('walkCorrection').length, missing: of('walkMissing').length,
    wake, wakeToCliStdout, waits: waits.length, timeouts: waits.filter(r => !r.events.length).length,
    events: counts(waits.flatMap(w => w.events.map(e => e.type))), cpuCores: distribution(cores),
    greetings: { attempted: greetings.length, sent: greetings.filter(r => r.status===200).length, accepted: acceptedGreetings.size },
    invites: { sent: issued.size, timed: [...issued.values()].filter(i => i.expiresAt).length, missed: missed.size },
    httpErrorsAndCliRejections: counts(failures), circles, hits: hits.length, knockedOut: hits.filter(r => r.knockedOut).length,
    cooldown: hits.filter(r => r.knockedOut).map(r => ({actor:r.actor, seconds:r.cooldown, at:r.at, spawn:r.tile})),
    votes: of('vote').filter(r=>r.status===200).length, group: of('group').at(-1)?.phase, permanent: of('permanent').length > 0,
    commandsByAgent: Object.fromEntries(actors.filter(a => a.startsWith('A')).map(actor => [actor,counts(cli.filter(r => r.actor===actor && r.code===0).map(r=>r.command))])),
    maxRosterAgeMs: vitals.length ? Math.max(...vitals.map(r => r.rosterAgeMs ?? Infinity)) : null,
  };
  const { faults, group, permanent } = summary;
  const checks = [
    ['900 seconds', !!window && rows.some(r => r.kind==='windowEnd' && r.at>=window.end)],
    ['15 live sockets, no crash or disconnect', actors.length===15 && !faults.length && summary.maxRosterAgeMs!==null && summary.maxRosterAgeMs < 5000],
    ['8 walking humans', new Set(of('walkReply').map(r => r.actor)).size===8 && !summary.missing && summary.walksSent===walks.count+summary.corrections],
    ['6 CLI Agents use wait throughout', actors.filter(a=>a.startsWith('A')).length===6 && actors.filter(a=>a.startsWith('A')).every(a=>
      Array.from({length:15},(_,minute)=>waits.some(w=>w.actor===a && w.at>=window.start+minute*60000 && w.at<window.start+(minute+1)*60000)).every(Boolean))],
    ['CLI answers invitations, private messages and group digests', ['Invited','Said','Digest'].every(e=>summary.events[e]>0) && ['answer','say','memo'].every(c=>cli.some(r=>r.command===c && r.code===0))],
    ['circle settled, minute-five ballot active', circles.some(c=>c.formingMs>0) && group==='Active' && summary.votes>0],
    ['mutual permanent friendship', permanent], ['observed repel and cooldown', summary.knockedOut>0],
    ['Walk to Status p95 <= 150 ms', walks.count>0 && walks.p95<=150],
    ['wait wake p95 <= 300 ms', wake.count>0 && wake.p95<=300 && wakeToCliStdout.p95<=300],
  ];
  return { ...summary, checks: checks.map(([name,pass])=>({name,pass})) };
}
