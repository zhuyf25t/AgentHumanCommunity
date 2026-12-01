// 聊天面板当前显示哪一页（README §18.11）：会话列表 / 通讯录 / 请求收件箱。弹窗的「查看全部」会切到请求页。
import { create } from "zustand";

export type DockView = "list" | "contacts" | "requests";
const store = create<DockView>(() => "list");

export const useDockView = (): DockView => store();
export const setDockView = (view: DockView): void => store.setState(view, true);
