import { create } from "zustand";
import type { InboxEntry, Relations } from "@/infrastructure/contract";

export type SocialState = {
  relations: Relations | null;
  inbox: readonly InboxEntry[];
  syncedAt: number | null;
};

function initialState(): SocialState {
  return { relations: null, inbox: [], syncedAt: null };
}

const store = create<SocialState>(initialState);

export const useSocial = (): SocialState => store();
export const getSocialSnap = (): SocialState => store.getState();
export const setSocial = (next: SocialState | ((state: SocialState) => SocialState) | null): void => {
  store.setState(next ?? initialState(), true);
};
