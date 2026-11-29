// 全局核心数据：世界信息（lec05：store 私有，只导出 use / getSnap / set）。
import { create } from "zustand";
import type { WorldInfo } from "@/infrastructure/contract";

type WorldStoreState = { worldInfo: WorldInfo | null };

const worldStore = create<WorldStoreState>(() => ({ worldInfo: null }));

export const useWorldInfo = (): WorldInfo | null => worldStore((state) => state.worldInfo);
export const getWorldInfoSnap = (): WorldInfo | null => worldStore.getState().worldInfo;
export const setWorldInfo = (worldInfo: WorldInfo): void => worldStore.setState({ worldInfo });
