import type { Facing, ServerFrame } from "../src/infrastructure/contract";

export type WorldWire = { atMs: number; socket: string } & (
  { type: "sent"; payload: { kind: "Walk"; dir: Facing; seq?: number } } |
  { type: "received"; payload: ServerFrame } |
  { type: "closed" }
);
type WalkPair = { sendIndex: number; replyIndices: number[]; ms: number | null;
  ackMs: number | null; pairedBy: string; ackIndex?: number };

/** 066: the reply to a Walk that carried seq — its Status ack, or the Correction that rewinds exactly that Walk. */
export function replyBySeq(wire: WorldWire[], sendIndex: number, kind: "Status" | "Correction"): number | undefined {
  const sent = wire[sendIndex];
  if (sent?.type !== "sent" || sent.payload.seq === undefined) return undefined;
  for (let i = sendIndex + 1; i < wire.length; i++) {
    const reply = wire[i]!;
    if (reply.socket !== sent.socket || reply.type !== "received") continue;
    if (kind === "Status" && reply.payload.kind === "Status" && reply.payload.ack === sent.payload.seq) return i;
    if (kind === "Correction" && reply.payload.kind === "Correction" && reply.payload.seq === sent.payload.seq) return i;
  }
  return undefined;
}

export function pairWalkStatuses(wire: WorldWire[]) {
  const pairs: WalkPair[] = [];
  const previousStatusBySocket = new Map<string, string>();
  const snapshot = (entry: WorldWire | undefined) => entry?.type === "received" && entry.payload.kind === "Status"
    ? JSON.stringify([entry.payload.self.avatar, entry.payload.self.route]) : null;
  for (const [index, entry] of wire.entries()) {
    const previous = snapshot(entry);
    if (previous !== null) previousStatusBySocket.set(entry.socket, previous);
    if (entry.type !== "sent") continue;
    if (entry.payload.seq !== undefined) {
      const acked = replyBySeq(wire, index, "Status");
      const ms = acked === undefined ? null : wire[acked]!.atMs - entry.atMs;
      pairs.push({ sendIndex: index, replyIndices: acked === undefined ? [] : [acked], ms, ackMs: ms,
        pairedBy: acked === undefined ? "missing" : "seq", ackIndex: acked });
      continue;
    }
    const replyIndices: number[] = [];
    for (let i = index + 1; i < wire.length; i++) {
      const reply = wire[i]!;
      if (reply.socket !== entry.socket) continue;
      if (reply.type === "sent" || reply.type === "closed" || reply.payload.kind === "Correction") break;
      if (reply.payload.kind === "Status") replyIndices.push(i);
    }
    const chosen = replyIndices[0];
    const first = chosen === undefined ? null : snapshot(wire[chosen]);
    let ackIndex = chosen;
    let pairedBy = chosen === undefined ? "missing" : "sole Status";
    // Gateway.refreshMovementStatus suppresses repeated avatar/route snapshots. A repeat
    // identifies the direct reply, including when the server has queued a turn.
    if (first !== null && replyIndices.length > 1) {
      if (first === previousStatusBySocket.get(entry.socket)) pairedBy = "first repeats previous avatar and route";
      else {
        const repeated = replyIndices.slice(1).find((candidate, offset) =>
          snapshot(wire[candidate]) === snapshot(wire[replyIndices[offset]!]));
        ackIndex = repeated ?? replyIndices.at(-1);
        pairedBy = repeated === undefined ? "latest candidate for ambiguous interval" : "later repeats previous avatar and route";
      }
    }
    pairs.push({ sendIndex: index, replyIndices,
      ms: chosen === undefined ? null : wire[chosen]!.atMs - entry.atMs,
      ackMs: ackIndex === undefined ? null : wire[ackIndex]!.atMs - entry.atMs, pairedBy, ackIndex });
  }
  return pairs;
}

export function latencySummary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (part: number) => sorted[Math.ceil(part * sorted.length) - 1] ?? null;
  return { count: values.length, min: sorted[0] ?? null, p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99),
    max: sorted.at(-1) ?? null, distribution: sorted };
}
