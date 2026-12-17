import type { BrowserRequest } from '../../src/platform/http/BrowserRequest'
import { sendRequest } from '../../src/platform/http/sendRequest'
import { EnterWorldAPI } from '../../src/apis/world/campus/EnterWorldAPI'
import { LoginAPI } from '../../src/apis/identity/sessions/LoginAPI'
import { BrowseDirectoryAPI } from '../../src/apis/profile/BrowseDirectoryAPI'
import { type ConversationId } from '../../src/apis/chat/objects/ConversationId'
import { MessageSchema } from '../../src/apis/chat/objects/messages/Message'
import { GetGlobalChatAPI } from '../../src/apis/community/global/GetGlobalChatAPI'
import { type GlobalSeq } from '../../src/apis/community/objects/global/GlobalLine'
import { type AccountId } from '../../src/apis/identity/objects/AccountId'
import { type LoginRequest } from '../../src/apis/identity/objects/apiTypes/LoginRequest'
import { type PilotLeaseId } from '../../src/apis/realtime/objects/PilotLeaseId'
import { type UsePortalRequest } from '../../src/apis/world/objects/apiTypes/campus/UsePortalRequest'
import { type WalkSeq } from '../../src/apis/world/objects/movement/WalkSeq'

// 只用 tsc 检查。移除约束后，对应的 @ts-expect-error 必须因不再有诊断而报错。
export function httpNegativeCases(
  lease: PilotLeaseId, portal: UsePortalRequest, login: LoginRequest,
  accountId: AccountId, conversation: ConversationId
): void {
  const query: BrowserRequest = { operation: 'GetHistory', input: { conversation } }
  void sendRequest(query)
  void sendRequest({ operation: 'UsePortal', input: portal, lease })
  // @ts-expect-error 六条空间操作都需要本窗口凭证
  void sendRequest({ operation: 'UsePortal', input: portal })
  // @ts-expect-error 非空间接口不能带操控凭证
  void sendRequest({ operation: 'Login', input: login, lease })
  // @ts-expect-error 无业务参数的接口不能传 JSON
  void sendRequest({ operation: 'Logout', input: {} })
  // @ts-expect-error 账户编号不同于会话编号
  void sendRequest({ operation: 'GetHistory', input: { conversation: accountId } })
  // @ts-expect-error 显式 undefined 不等于省略
  void sendRequest({ operation: 'GetHistory', input: { conversation, limit: undefined } })
  // @ts-expect-error 过门不能使用手写地址、方法和字符串正文
  void sendRequest({ method: 'POST', path: '/api/v1/world/portal', body: '{}' })
  // @ts-expect-error 查询聊天历史不能自行指定 204
  void sendRequest(query, 204)
  // @ts-expect-error 登录不能指定另一种响应解码器
  void sendRequest({ operation: 'Login', input: login }, 200, 'MessageSchema')
  const extra = { operation: 'GetCard', input: { accountId }, method: 'PUT' } as const
  // @ts-expect-error 通过变量附加 HTTP 方法也应失败
  void sendRequest(extra)
  // @ts-expect-error 浏览器没有接入端的兑换操作
  void sendRequest({ operation: 'PairAgent' })
  // @ts-expect-error 调用端不能自行指定状态码
  void sendRequest({ operation: 'Logout', status: 200 })
  // @ts-expect-error 构造器需要凭证及 EnterWorldRequest
  new EnterWorldAPI(lease)
  // @ts-expect-error 登录类只收已验证的凭据
  new LoginAPI({ email: 'x@y.test', password: '12345678' })
  // @ts-expect-error 搜索词需先通过 DirectorySearchTermSchema
  new BrowseDirectoryAPI({ q: 'raw' })
}
export function checkGlobalCursor(walk: WalkSeq, position: GlobalSeq) {
  new GetGlobalChatAPI({after: 0})
  new GetGlobalChatAPI({after: position})
  // @ts-expect-error 移动步号不能充当全服聊天游标
  new GetGlobalChatAPI({after: walk})
}
