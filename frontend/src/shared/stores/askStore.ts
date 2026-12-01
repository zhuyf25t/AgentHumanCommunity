// 主人尚未回答的请示（README §18.4，工单 054）。来源：GET agent/asks 的初始列表 + Relay 的 AskPosted / AskClosed。
import { create } from "zustand";
import type { OwnerAsk } from "@/infrastructure/contract";

const store = create<readonly OwnerAsk[]>(() => []);

export const useAsks = (): readonly OwnerAsk[] => store();
export const getAsksSnap = (): readonly OwnerAsk[] => store.getState();
export const setAsks = (next: readonly OwnerAsk[] | ((state: readonly OwnerAsk[]) => readonly OwnerAsk[])): void => {
  store.setState(next, true);
};

/** 收到 AskPosted：按提问时间插入（同 id 只保留一份）。 */
export function addAsk(ask: OwnerAsk): void {
  setAsks((list) => [...list.filter((item) => item.id !== ask.id), ask].sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt)));
}
/** 收到 AskClosed 或本页已回答。 */
export function removeAsk(id: string): void {
  setAsks((list) => list.filter((item) => item.id !== id));
}
