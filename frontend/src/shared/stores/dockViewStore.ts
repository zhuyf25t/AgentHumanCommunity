// 聊天面板当前显示哪一页（README §18.11）：会话列表 / 通讯录 / 请求收件箱。弹窗的「查看全部」会切到请求页。
// 会话在当前这一页里打开（从通讯录点进去，返回就回到通讯录；主人反馈 2026-12-08）。
import { create } from "zustand";
import { setChat } from "./chatStore";

export type DockView = "list" | "contacts" | "requests";
const store = create<DockView>(() => "list");

export const useDockView = (): DockView => store();
export const setDockView = (view: DockView): void => store.setState(view, true);

/** 用户主动切换页签：落在该页的列表上，而不是上一页里打开的会话。 */
export function showDockView(view: DockView): void {
  setChat((chat) => (chat.open === null ? chat : { ...chat, open: null }));
  setDockView(view);
}
