// 清空聊天记录 / 删除已解散会话的记录（主人反馈 2026-12-08）。只影响自己：对方和其他成员看到的记录不变。
import type { ClearResult } from "@/infrastructure/contract";
import { socialClient } from "@/infrastructure/socialClient";
import type { Outcome } from "@/shared/commandState";
import { getChatSnap, setChat } from "@/shared/stores/chatStore";
import { getSocialSnap, setSocial } from "@/shared/stores/socialStore";
import { clearPoint, forgetUpTo, inboxAfterClear } from "../functions/history";

export async function clearConversation(conversation: string): Promise<Outcome<ClearResult>> {
  const entry = getSocialSnap().inbox.find((item) => item.conversation === conversation);
  const upTo = clearPoint(getChatSnap().messages.get(conversation), entry);
  const outcome = await socialClient.clearHistory(conversation, upTo);
  if (outcome.kind === "succeeded") {
    const { clearedTo } = outcome.result;
    setChat((chat) => ({
      ...chat,
      messages: new Map(chat.messages).set(conversation, forgetUpTo(chat.messages.get(conversation), clearedTo)),
      reachedStart: new Set(chat.reachedStart).add(conversation),
    }));
    setSocial((social) => ({ ...social, inbox: inboxAfterClear(social.inbox, conversation, clearedTo) }));
  }
  return outcome;
}

/** 已消散的圈：清空后它就从消息列表里消失，顺手关掉正在看的这段会话。 */
export async function deleteConversation(conversation: string): Promise<Outcome<ClearResult>> {
  const outcome = await clearConversation(conversation);
  if (outcome.kind === "succeeded") setChat((chat) => (chat.open === conversation ? { ...chat, open: null } : chat));
  return outcome;
}
