import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Message } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import type { CommandState, Failure, Outcome } from "@/shared/commandState";
import { getChatSnap, setChat, useChat } from "@/shared/stores/chatStore";
import { getLiveWorldSnap } from "@/shared/stores/liveWorldStore";
import { recordSpend, resetMp } from "@/shared/stores/mpStore";
import { getWorldInfoSnap } from "@/shared/stores/worldStore";
import { getSocialSnap } from "@/shared/stores/socialStore";
import { chatWritability } from "../functions/circles";
import { codePoints, mergeMessages, readTarget } from "../functions/chat";
import { expireSession, isAccount, useVisiblePoll } from "./useSocialSync";
import { newKey } from "@/shared/uuid";

export type ConversationController = {
  draft: string; setDraft: (text: string) => void; send: () => void; sending: boolean;
  loadEarlier: () => void; loadingEarlier: boolean; error: Failure | null; refreshHistory: () => void;
};

function addMessages(id: string, page: readonly Message[], reachedBeginning: boolean, latest = false) {
  setChat((prev) => {
    const messages = new Map(prev.messages);
    let cached = messages.get(id) ?? [];
    const reachedStart = new Set(prev.reachedStart);
    const oldest = page.at(-1)?.seq;
    if (latest && page.length === 50 && oldest !== undefined && oldest > 1 && !cached.some((m) => m.seq === oldest - 1)) {
      // 后台积累超过一页：从最新的连续区间向前翻页，才不会跳过中间缺失的消息。
      cached = cached.filter((m) => m.seq >= oldest);
      reachedStart.delete(id);
    }
    messages.set(id, mergeMessages(cached, page));
    if (reachedBeginning) reachedStart.add(id);
    return { ...prev, messages, reachedStart };
  });
}

function viewing(id: string) {
  const chat = getChatSnap();
  return chat.expanded && chat.open === id && document.visibilityState === "visible";
}

export function useConversation(accountId: string | null, refresh: () => void): ConversationController {
  const { expanded, open, messages } = useChat();
  const latestSeq = open ? messages.get(open)?.at(-1)?.seq : undefined;
  const [draft, updateDraft] = useState("");
  const [sending, setSending] = useState<CommandState<Message>>({ kind: "idle" });
  const [earlier, setEarlier] = useState(false);
  const [historyError, setHistoryError] = useState<Failure | null>(null);
  const historyFlight = useRef<Promise<Outcome<Message[]>> | null>(null);

  const owner = useMemo(() => ({
    mounted: true, reported: new Map<string, number>(), reading: new Set<string>(),
  }), [accountId]);
  const editor = useMemo(() => ({
    active: true, sending: false, earlier: false, attempted: null as { text: string; key: string } | null,
  }), [owner, open]);
  useEffect(() => {
    owner.mounted = true;
    return () => { owner.mounted = false; };
  }, [owner]);
  useEffect(() => {
    editor.active = true;
    updateDraft("");
    setSending({ kind: "idle" });
    setEarlier(false);
    setHistoryError(null);
    return () => { editor.active = false; };
  }, [editor]);

  const reportRead = useCallback(async (id: string) => {
    if (!owner.mounted || !isAccount(accountId) || !viewing(id) || owner.reading.has(id)) return;
    owner.reading.add(id);
    let advanced = false;
    try {
      // 上报在途时仍可能收到新消息。每次成功后再检查最新位置。
      while (owner.mounted && isAccount(accountId) && viewing(id)) {
        const target = readTarget(getChatSnap().messages.get(id) ?? [], owner.reported.get(id) ?? null);
        if (target === null) return;
        const reply = await socialClient.markRead(id, target);
        if (!owner.mounted || !isAccount(accountId)) return;
        if (reply.kind === "failed") {
          expireSession(reply.failure, accountId);
          return; // 保留旧位置，下一轮 history 再判断。
        }
        owner.reported.set(id, target);
        advanced = true;
      }
    } finally {
      owner.reading.delete(id);
      if (advanced && owner.mounted && isAccount(accountId)) refresh();
    }
  }, [accountId, owner, refresh]);

  const fetchPage = useCallback(async (id: string, before: number | undefined, current: () => boolean) => {
    if (!current() || !isAccount(accountId) || !viewing(id)) return false;
    const request = socialClient.history(id, before, 50);
    historyFlight.current = request;
    let result: Outcome<Message[]>;
    try {
      result = await request;
    } finally {
      if (historyFlight.current === request) historyFlight.current = null;
    }
    if (!current() || !isAccount(accountId) || !viewing(id)) return false;
    if (result.kind === "failed") {
      if (!expireSession(result.failure, accountId)) setHistoryError(result.failure);
      return result.failure.kind === "transport";
    }
    setHistoryError(null);
    addMessages(id, result.result, result.result.length < 50 || result.result.some((m) => m.seq === 1), before === undefined);
    await reportRead(id);
    return false;
  }, [accountId, reportRead]);

  const poll = useCallback(async (current: () => boolean) => {
    if (!open) return false;
    while (historyFlight.current && current()) await historyFlight.current;
    return fetchPage(open, undefined, current);
  }, [open, fetchPage]);
  const refreshHistory = useVisiblePoll(accountId && expanded && open ? accountId + "/" + open : null, 30000, poll);
  useEffect(() => {
    if (expanded && open && latestSeq !== undefined) void reportRead(open);
  }, [expanded, open, latestSeq, reportRead]);

  async function loadEarlier() {
    if (!open || !isAccount(accountId) || !viewing(open) || editor.earlier || getChatSnap().reachedStart.has(open)) return;
    const before = getChatSnap().messages.get(open)?.[0]?.seq;
    if (before === undefined) return;
    editor.earlier = true;
    setEarlier(true);
    try {
      // 翻页与最新一页串行取数，重连刷新也不会被翻页跳过。
      while (historyFlight.current && editor.active) await historyFlight.current;
      await fetchPage(open, before, () => editor.active);
    } finally {
      editor.earlier = false;
      if (editor.active) setEarlier(false);
    }
  }

  function setDraft(text: string) {
    if (editor.sending) return;
    if (text !== draft) editor.attempted = null;
    updateDraft(text);
    setSending({ kind: "idle" });
  }
  async function send() {
    if (!open || !isAccount(accountId) || !viewing(open) || editor.sending || !draft.trim() || codePoints(draft) > 500) return;
    const { inbox, relations } = getSocialSnap();
    const rules = getWorldInfoSnap()?.rules;
    if (!rules || !chatWritability(open, inbox, relations, getLiveWorldSnap().localPos, rules.circleRadius, Date.now(), accountId).writable) return;
    if (editor.attempted?.text !== draft) editor.attempted = { text: draft, key: newKey() };
    editor.sending = true;
    setSending({ kind: "submitting" });
    const sentAtMs = Date.now();
    const result = await socialClient.send(open, draft, editor.attempted.key);
    editor.sending = false;
    if (!owner.mounted || !isAccount(accountId)) return;
    if (result.kind === "failed" && expireSession(result.failure, accountId)) return;
    if (result.kind === "failed" && result.failure.kind === "command" && result.failure.error.kind === "NotEnoughMp") {
      resetMp(result.failure.error.current);
    }
    if (editor.active) setSending(result);
    if (result.kind === "succeeded") {
      recordSpend(rules.messageCost, sentAtMs);
      if (editor.active) {
        editor.attempted = null;
        updateDraft("");
      }
      addMessages(open, [result.result], result.result.seq === 1);
      refresh();
      void reportRead(open);
    }
  }

  // 稳定的函数引用（065 r3）：世界页逐帧重渲染时，聊天面板的 memo 才能命中；调用时总是执行最新版本。
  const latest = useRef({ setDraft, send, loadEarlier });
  latest.current = { setDraft, send, loadEarlier };
  const stable = useMemo(() => ({
    setDraft: (text: string) => latest.current.setDraft(text),
    send: () => latest.current.send(),
    loadEarlier: () => latest.current.loadEarlier(),
  }), []);
  const busy = sending.kind === "submitting";
  const error = sending.kind === "failed" ? sending.failure : historyError;
  return useMemo(() => ({
    draft, setDraft: stable.setDraft, send: stable.send, sending: busy, loadEarlier: stable.loadEarlier, loadingEarlier: earlier,
    refreshHistory, error,
  }), [draft, stable, busy, earlier, refreshHistory, error]);
}
