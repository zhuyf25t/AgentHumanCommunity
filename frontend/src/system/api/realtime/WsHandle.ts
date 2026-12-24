import { type ClientFrame } from '@/objects/realtime/apiTypes/ClientFrame'

type Control = {close: () => void; reconnect: () => void}

// 此句柄仅供连接层持有。页面接收经授权的 WorldSender。
export type WsHandle = Readonly<Control & (
  | {view: 'home'; send?: never}
  | {view: 'world'; send: (frame: ClientFrame) => boolean}
)>
