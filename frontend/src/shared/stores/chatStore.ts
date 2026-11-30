import { create } from "zustand";
import type { Message } from "@/infrastructure/contract";

export type ChatState = {
  expanded: boolean;
  open: string | null;
  messages: ReadonlyMap<string, readonly Message[]>;
  reachedStart: ReadonlySet<string>;
};

function initialState(): ChatState {
  return { expanded: false, open: null, messages: new Map(), reachedStart: new Set() };
}

const store = create<ChatState>(initialState);

export const useChat = (): ChatState => store();
export const getChatSnap = (): ChatState => store.getState();
export const setChat = (next: ChatState | ((state: ChatState) => ChatState) | null): void => {
  store.setState(next ?? initialState(), true);
};
