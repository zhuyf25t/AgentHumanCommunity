import { create } from "zustand";
import type { PlayerCard } from "@/infrastructure/contract";

export type CardEntry =
  | { kind: "loading" }
  | { kind: "known"; card: PlayerCard }
  | { kind: "unknown"; retryAfter: number };

type Cards = ReadonlyMap<string, CardEntry>;
const store = create<Cards>(() => new Map());

export const useCards = (): Cards => store();
export const getCardsSnap = (): Cards => store.getState();
export const setCards = (next: Cards | ((state: Cards) => Cards) | null): void => {
  store.setState(next ?? new Map<string, CardEntry>(), true);
};
