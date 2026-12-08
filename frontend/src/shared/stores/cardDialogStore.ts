// 名片弹窗（主人反馈 2026-12-08：找不到看别人名片的入口）：聊天标题、通讯录头像、请求列表都能打开同一个弹窗。
import { create } from "zustand";

const store = create<string | null>(() => null);

export const useCardDialog = (): string | null => store();
export const openCard = (accountId: string): void => store.setState(accountId, true);
export const closeCard = (): void => store.setState(null, true);
