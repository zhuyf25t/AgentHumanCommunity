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
    return [{ transport: w.end-first, stdout: w.delivered-first, resumed: w.resumed-first, actor: w.actor }];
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
  for (let i=1;i<cpu.length;i++) {
    const a = cpu[i-1], b = cpu[i];
    const dt = (b.sampled ?? b.at) - (a.sampled ?? a.at);
    if (dt>0 && a.processStart===b.processStart) cores.push((b.seconds-a.seconds)*1000/dt);
  }
  const hits = of('hit');
  const ballot = of('ballot')[0];
  const votes = of('vote').filter(v=>v.status===200 && v.group===ballot?.id);
  const finalGroup = of('group').filter(g=>g.id===ballot?.id).at(-1);
  const eventActions = new Map(waits.flatMap(w=>w.events.map(e=>[w.actor+'/'+e.seq, e.event])));
  const handled = cli.filter(c=>c.code===0).map(c=>({ command:c.command, target:c.target, event:eventActions.get(c.actor+'/'+c.eventSeq) }));
  const dmReplies = handled.filter(c=>c.command==='say' && c.event?.place?.kind==='Dm' && c.target==='@'+c.event.line.from).length;
  const digestReplies = handled.filter(c=>c.command==='say' && c.event?.kind==='Digest' && c.target===c.event.ref).length;
  const inviteAnswers = handled.filter(c=>c.command==='answer' && c.event?.kind==='Invited').length;
  const matureTimed = [...issued.values()].filter(i=>i.expiresAt && Date.parse(i.expiresAt)<=window.end);
  const summary = {
    start: window?.start, end: window?.end, rules: window?.rules, faults: rows.filter(r => r.kind === 'fault').map(r => r.message),
    actors, actorMp: Object.fromEntries(actors.map(actor => [actor, distribution(vitals.filter(r => r.actor === actor).map(r => r.mp))])),
    walks, walksSent: of('walk').length, corrections: of('walkCorrection').length, missing: of('walkMissing').length,
    wake, wakeToCliStdout, wakeToActionLoop: distribution(waking.map(r=>r.resumed).filter(Number.isFinite)),
    wakesPerAgent: counts(waking.map(r=>r.actor)), waits: waits.length, timeouts: waits.filter(r => !r.events.length).length,
    events: counts(waits.flatMap(w => w.events.map(e => e.type))), cpuCores: distribution(cores), hostLogicalCores: cpu[0]?.logicalCores,
    greetings: { attempted: greetings.length, sent: greetings.filter(r => r.status===200).length, accepted: acceptedGreetings.size },
    invites: { sent: issued.size, timed: [...issued.values()].filter(i => i.expiresAt).length, matureTimed:matureTimed.length,
      expiredMature: matureTimed.filter(i=>missed.has(JSON.stringify([i.from,i.to,i.subject,i.expiresAt]))).length, missed: missed.size },
    httpErrorsAndCliRejections: counts(failures), circles, hits: hits.length, knockedOut: hits.filter(r => r.knockedOut).length,
    cooldown: hits.filter(r => r.knockedOut).map(r => ({actor:r.actor, seconds:r.cooldown, at:r.at, spawn:r.tile})),
    votes:votes.length, ballot, finalGroup, group:finalGroup?.phase, dmReplies, digestReplies, inviteAnswers,
    permanent: of('permanent').length > 0, observedRepels: http.filter(r=>r.path==='world/repel' && r.status===200).length,
    commandsByAgent: Object.fromEntries(actors.filter(a => a.startsWith('A')).map(actor => [actor,counts(cli.filter(r => r.actor===actor && r.code===0).map(r=>r.command))])),
    maxRosterAgeMs: vitals.length ? Math.max(...vitals.map(r => r.rosterAgeMs ?? Infinity)) : null,
  };
  const { faults, group, permanent } = summary;
  const checks = [
    ['900 seconds', !!window && rows.some(r => r.kind==='windowEnd' && r.at>=window.end)],
    ['15 live sockets, no crash or disconnect', actors.length===15 && !faults.length && vitals.length===15*180 && summary.maxRosterAgeMs!==null && summary.maxRosterAgeMs < 5000],
    ['JVM CPU sampled throughout the 15 minutes', cores.length===30 && cores.every(n=>n>=0)],
    ['8 walking humans', new Set(of('walkReply').map(r => r.actor)).size===8 && !summary.missing && summary.walksSent===walks.count+summary.corrections],
    ['6 CLI Agents use wait throughout', actors.filter(a=>a.startsWith('A')).length===6 && actors.filter(a=>a.startsWith('A')).every(a=>
      Array.from({length:15},(_,minute)=>waits.some(w=>w.actor===a && w.at>=window.start+minute*60000 && w.at<window.start+(minute+1)*60000)).every(Boolean))],
    ['CLI answers invitations, private messages and group digests', inviteAnswers>0 && dmReplies>0 && digestReplies>0],
    ['circle settled, minute-five ballot active', circles.some(c=>c.id===ballot?.circle && c.formingMs>0) &&
      Math.abs(ballot.sent-ballot.scheduled)<=2000 && group==='Active' && ballot.candidates.length>0 &&
      ballot.candidates.every(id=>votes.some(v=>v.voter===id && v.accept===finalGroup.memberIds.includes(id)))],
    ['mutual permanent friendship', permanent], ['observed repel and cooldown', summary.knockedOut>0 && summary.observedRepels===hits.length &&
      cli.some(c=>c.error==='Cooldown') && of('vitals').some(v=>v.cooldownUntil && Date.parse(v.cooldownUntil)>v.at && v.controller==='Agent')],
    ['Walk to Status p95 <= 150 ms', walks.count>0 && walks.p95<=150],
    ['wait wake p95 <= 300 ms', Object.keys(summary.wakesPerAgent).length===6 && wake.p95<=300 && wakeToCliStdout.p95<=300],
  ];
  return { ...summary, checks: checks.map(([name,pass])=>({name,pass})) };
}
