// 「你的 Agent 想问你」卡片（README §18.4，工单 054）：显示在聊天面板顶部，聊天面板收起时也显示。
import { useEffect, useState } from "react";
import { OwnerAskListSchema, type OwnerAsk } from "@/infrastructure/contract";
import { getJson, sendJsonNoContent } from "@/infrastructure/httpClient";
import { removeAsk, setAsks, useAsks } from "@/shared/stores/askStore";

/** 登录后取一次初始列表；之后由 Relay 的 AskPosted / AskClosed 增删。 */
export function useLoadAsks(accountId: string | null): void {
  useEffect(() => {
    if (accountId === null) { setAsks([]); return; }
    let live = true;
    void getJson("/api/v1/agent/asks", OwnerAskListSchema).then((result) => {
      if (live && result.kind === "succeeded") setAsks(result.result);
    });
    return () => { live = false; };
  }, [accountId]);
}

function AskCard({ ask }: { ask: OwnerAsk }) {
  const [state, setState] = useState<{ kind: "idle" } | { kind: "sending"; choice: number } | { kind: "failed" }>({ kind: "idle" });
  const minutesLeft = Math.max(0, Math.ceil((Date.parse(ask.expiresAt) - Date.now()) / 60_000));
  async function answer(choice: number) {
    setState({ kind: "sending", choice });
    const result = await sendJsonNoContent("/api/v1/agent/asks/answer", { ask: ask.id, choice });
    if (result.kind === "succeeded") removeAsk(ask.id);
    else setState({ kind: "failed" });
  }
  return (
    <article data-testid="ask-card" data-ask={ask.id}
      className="grid gap-2 rounded-[12px] border border-agent/45 bg-agent/15 p-3 text-sm">
      <b className="text-xs text-[#eab1ee]">你的 Agent 想问你 · {minutesLeft} 分钟内有效</b>
      <p className="m-0 [overflow-wrap:anywhere]">{ask.question}</p>
      <div className="flex flex-wrap gap-1.5">
        {ask.options.map((option, index) => (
          <button key={option} type="button" data-testid="ask-option" data-choice={index}
            className={index === 0 ? "pixel-button !bg-human !text-[#1d1206] !font-bold" : "pixel-button"}
            disabled={state.kind === "sending"} onClick={() => void answer(index)}>
            {state.kind === "sending" && state.choice === index ? "发送中…" : option}
          </button>
        ))}
      </div>
      {state.kind === "failed" && <p role="alert" className="m-0 text-xs text-danger">没有送达，可能已经过期。稍后再试。</p>}
    </article>
  );
}

export function AskCards() {
  const asks = useAsks();
  if (!asks.length) return null;
  return (
    <section aria-label="请示" data-testid="ask-cards" className="grid gap-2 px-3 pb-2">
      {asks.map((ask) => <AskCard key={ask.id} ask={ask} />)}
    </section>
  );
}
