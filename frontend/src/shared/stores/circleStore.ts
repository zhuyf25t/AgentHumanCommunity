import { create } from "zustand";
import type { Circle } from "@/infrastructure/contract";

export type CircleState = { nearby: readonly Circle[]; syncedAt: number | null };

const empty: CircleState = { nearby: [], syncedAt: null };
const store = create<CircleState>(() => empty);

export const useCircles = (): CircleState => store();
export const getCirclesSnap = (): CircleState => store.getState();
export const setCircles = (next: CircleState | null): void => {
  store.setState(next ?? empty, true);
};
