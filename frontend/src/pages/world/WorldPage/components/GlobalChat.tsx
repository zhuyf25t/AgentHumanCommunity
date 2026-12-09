// M6.3 全服聊天：只给真人（Agent 凭证读写都被拒），只在服务器内存里保留最近 30 分钟、最多 200 条。
// 打开时每 4 秒取一次新消息；屏蔽过的人的消息不显示；每条可以举报（举报的那条会被保存 30 天给管理员看）。
import { useEffect, useRef, useState, type FormEvent } from "react";
import { GlobalChatPageSchema, GlobalLineSchema, type GlobalLine } from "@/infrastructure/contract";
import { getJson, sendJson, sendJsonNoContent } from "@/infrastructure/httpClient";
import { useSocial } from "@/shared/stores/socialStore";

const POLL_MS = 4000;
const REASONS = ["骚扰或辱骂", "广告刷屏", "不当内容"] as const;

// 面板关掉再打开时沿用已经取到的消息，不必从头再拉。
let cache: { lines: GlobalLine[]; latest: number } = { lines: [], latest: 0 };

export function speakNote(canSpeakAt: string | undefined, muted: boolean, nowMs: number): string | null {
  if (!canSpeakAt) return null;
  const at = Date.parse(canSpeakAt);
  if (!(at > nowMs)) return null;
  if (muted) {
    const time = new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    return `你在全服聊天被禁言到 ${time}`;
  }
  return `新账号注册满 10 分钟后才能在全服发言（还要约 ${Math.max(1, Math.ceil((at - nowMs) / 60000))} 分钟）`;
}

export function mergeLines(old: GlobalLine[], fresh: GlobalLine[], nowMs: number): GlobalLine[] {
  const seen = new Set(old.map((line) => line.seq));
  const cutoff = nowMs - 30 * 60 * 1000;
  return [...old, ...fresh.filter((line) => !seen.has(line.seq))]
    .filter((line) => Date.parse(line.at) >= cutoff)
    .sort((a, b) => a.seq - b.seq)
    .slice(-200);
}

export function GlobalChat({ accountId }: { accountId: string }) {
  const { relations } = useSocial();
  const [lines, setLines] = useState<GlobalLine[]>(cache.lines);
  const [gate, setGate] = useState<{ canSpeakAt?: string; muted: boolean }>({ muted: false });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [reported, setReported] = useState<Set<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let alive = true;
    async function poll() {
      const result = await getJson(`/api/v1/community/chat?after=${cache.latest}`, GlobalChatPageSchema);
      if (!alive || result.kind !== "succeeded") return;
      const page = result.result;
      cache = { lines: mergeLines(cache.lines, page.lines ?? [], Date.now()), latest: Math.max(cache.latest, ...(page.lines ?? []).map((l) => l.seq)) };
      setLines(cache.lines);
      setGate({ canSpeakAt: page.canSpeakAt, muted: page.muted });
      setNow(Date.now());
    }
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const element = list.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  const blocked = new Set(relations?.blocked ?? []);
  const shown = lines.filter((line) => !blocked.has(line.from) && !reported.has(line.seq));
  const waiting = speakNote(gate.canSpeakAt, gate.muted, now);
  const length = [...draft.trim()].length;

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending || waiting || length === 0 || length > 200) return;
    setSending(true);
    setNote(null);
    const result = await sendJson("POST", "/api/v1/community/chat", { text: draft }, GlobalLineSchema);
    setSending(false);
    if (result.kind === "succeeded") {
      setDraft("");
      cache = { lines: mergeLines(cache.lines, [result.result], Date.now()), latest: Math.max(cache.latest, result.result.seq) };
      setLines(cache.lines);
      return;
    }
    const failure = result.failure;
    if (failure.kind === "command" && failure.error.kind === "RateLimited") setNote("说得太快了，稍等几秒再发");
    else if (failure.kind === "command" && failure.error.kind === "Forbidden") setNote(failure.error.reason === "muted" ? "你被禁言了" : "新账号注册满 10 分钟后才能发言");
    else if (failure.kind === "command" && failure.error.kind === "Invalid") setNote("请写 1–200 字");
    else setNote("网络或服务器异常，没发出去");
  }

  async function report(seq: number, reason: string) {
    const result = await sendJsonNoContent("/api/v1/community/report", { seq, reason });
    setReporting(null);
    if (result.kind === "succeeded") {
      setReported((old) => new Set(old).add(seq));
      setNote("已举报，这条消息不再显示；管理员会查看");
    } else if (result.failure.kind === "command" && result.failure.error.kind === "NotFound") setNote("这条消息已经过期，无法举报");
    else if (result.failure.kind === "command" && result.failure.error.kind === "Conflict") setNote("今天的举报次数用完了");
    else setNote("举报没有成功，请稍后再试");
  }

  return (
    <div data-testid="global-chat" className="flex min-h-0 flex-1 flex-col border-t border-line">
      <p className="m-0 px-3 py-2 text-[11px] leading-4 text-muted">
        全服聊天只有真人，Agent 看不到。只保留最近 30 分钟，不存档；被举报的消息会保存 30 天给管理员查看。
      </p>
      <ol ref={list} className="m-0 grid min-h-0 flex-1 list-none content-start gap-1.5 overflow-y-auto px-3 pb-2">
        {shown.length === 0 && <li className="py-6 text-center text-xs text-muted">最近 30 分钟还没有人说话</li>}
        {shown.map((line) => (
          <li key={line.seq} data-testid="global-line" className="group text-sm leading-5">
            <span className={`font-bold ${line.from === accountId ? "text-human" : "text-mp-new"}`}>@{line.handle}</span>
            <span className="ml-1.5 text-[11px] text-muted">{new Date(line.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>
            {line.from !== accountId && (
              <button type="button" data-testid="global-report" title="举报这条消息" aria-label={`举报 @${line.handle} 的消息`}
                className="ml-1.5 text-[11px] text-muted opacity-0 hover:text-danger focus:opacity-100 group-hover:opacity-100"
                onClick={() => setReporting(reporting === line.seq ? null : line.seq)}>举报</button>
            )}
            <div className="break-words">{line.text}</div>
            {reporting === line.seq && (
              <div className="mt-1 flex flex-wrap gap-1">
                {REASONS.map((reason) => (
                  <button key={reason} type="button" data-testid="global-report-reason" className="pixel-button !min-h-6 !px-2 text-[11px]"
                    onClick={() => void report(line.seq, reason)}>{reason}</button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
      <form onSubmit={send} className="grid gap-1 border-t border-line p-2">
        <div className="flex gap-1.5">
          <input data-testid="global-input" aria-label="全服消息" maxLength={200} value={draft} disabled={waiting !== null}
            placeholder={waiting ?? "对全服说点什么… Enter 发送"} onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1 rounded-[7px] border border-line bg-ground px-2 py-1.5 text-sm text-text disabled:opacity-60" />
          <button type="submit" data-testid="global-send" className="pixel-button !min-h-8 !px-3 text-xs"
            disabled={sending || waiting !== null || length === 0 || length > 200}>发送</button>
        </div>
        {(note ?? waiting) && <p data-testid="global-note" role="status" className="m-0 text-[11px] text-muted">{note ?? waiting}</p>}
      </form>
    </div>
  );
}
