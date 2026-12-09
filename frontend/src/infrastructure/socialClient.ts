import {
  CircleCreateRequestSchema, CircleRenameRequestSchema, CircleSchema, NearbyCirclesSchema,
  type Circle, type CircleCreateRequest, type CircleOpennessRequest, type CircleRenameRequest,
  type CircleRequest, type CircleRespondRequest, type Openness,
  AcquaintRequestSchema, HistorySchema, InboxSchema, InvitationSchema, MessageSchema, RelationsSchema, SendRequestSchema,
  type AcquaintRequest, type InboxEntry, type Invitation, type Message, type OtherRequest, type PromoteRequest,
  type ReadRequest, type Relations, type RespondRequest, type SendRequest,
  RequestsSchema, type Requests, GroupSchema, type Group,
  ClearResultSchema, type ClearRequest, type ClearResult,
} from "@/infrastructure/contract";
import { getJson, sendJson, sendJsonNoContent } from "@/infrastructure/httpClient";
import type { Outcome } from "@/shared/commandState";

const social = "/api/v1/social";
const chat = "/api/v1/chat";

function invalidRequest(): Outcome<never> {
  return { kind: "failed", failure: { kind: "command", error: { kind: "Invalid", field: "body", reason: "请求格式不符" } } };
}

export const socialClient = {
  relations(): Promise<Outcome<Relations>> {
    return getJson(`${social}/relations`, RelationsSchema);
  },

  /** 请求收件箱（README §18.9，工单 056）：待处理、错过的、排队数。 */
  requests(): Promise<Outcome<Requests>> {
    return getJson(`${social}/requests`, RequestsSchema);
  },

  dismissMissed(from: string, subject: Invitation["subject"]): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/requests/dismiss-missed`, { from, subject });
  },

  /** 永久群（工单 058）：只有圈主能发起，只接受人类会话凭证。 */
  saveAsGroup(circle: string, name: string): Promise<Outcome<Group>> {
    return sendJson("POST", `${social}/circle/save-as-group`, { circle, name }, GroupSchema);
  },
  /** 表决中的选择，或群主拉人后的接受 / 拒绝。 */
  respondGroup(group: string, accept: boolean): Promise<Outcome<Group>> {
    return sendJson("POST", `${social}/group/respond`, { group, accept }, GroupSchema);
  },
  /** 群主拉自己的永久好友进群。 */
  inviteToGroup(group: string, to: string): Promise<Outcome<Invitation>> {
    return sendJson("POST", `${social}/group/invite`, { group, to }, InvitationSchema);
  },

  /** 拉人进临时圈（工单 056）：邀请人须是圈成员，对方须在视野内。 */
  inviteToCircle(circle: string, to: string, key: string): Promise<Outcome<Invitation>> {
    return sendJson("POST", `${social}/circle/invite`, { circle, to, key }, InvitationSchema);
  },

  async acquaint(to: string, key: string, opening?: string): Promise<Outcome<Invitation>> {
    // M6.2：开场白可选，对方接受后自动成为私聊第一条。
    const text = opening?.trim();
    const request = AcquaintRequestSchema.safeParse((text ? { to, key, opening: text } : { to, key }) satisfies AcquaintRequest);
    return request.success
      ? sendJson("POST", `${social}/friend/acquaint`, request.data, InvitationSchema)
      : invalidRequest();
  },

  promote(to: string): Promise<Outcome<Invitation>> {
    return sendJson("POST", `${social}/friend/promote`, { to } satisfies PromoteRequest, InvitationSchema);
  },

  respond(from: string, subject: "Acquaint" | "Promote", accept: boolean): Promise<Outcome<Relations>> {
    const request: RespondRequest = { from, subject: { kind: subject }, accept };
    return sendJson("POST", `${social}/friend/respond`, request, RelationsSchema);
  },

  remove(other: string): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/friend/remove`, { other } satisfies OtherRequest);
  },

  block(other: string): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/block`, { other } satisfies OtherRequest);
  },

  unblock(other: string): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/unblock`, { other } satisfies OtherRequest);
  },

  inbox(): Promise<Outcome<InboxEntry[]>> {
    return getJson(`${chat}/inbox`, InboxSchema);
  },

  history(conversation: string, before?: number, limit?: number): Promise<Outcome<Message[]>> {
    const params = new URLSearchParams({ conversation });
    if (before !== undefined) params.set("before", String(before));
    if (limit !== undefined) params.set("limit", String(limit));
    return getJson(`${chat}/history?${params}`, HistorySchema);
  },

  async send(conversation: string, body: string, key: string): Promise<Outcome<Message>> {
    const request = SendRequestSchema.safeParse({ conversation, body, key } satisfies SendRequest);
    return request.success
      ? sendJson("POST", `${chat}/send`, request.data, MessageSchema)
      : invalidRequest();
  },

  markRead(conversation: string, upTo: number): Promise<Outcome<null>> {
    return sendJsonNoContent(`${chat}/read`, { conversation, upTo } satisfies ReadRequest);
  },

  /** 只对自己清空到 upTo；对方 / 其他成员的记录不变。清空后没有新消息的会话不再出现在消息列表。 */
  clearHistory(conversation: string, upTo: number): Promise<Outcome<ClearResult>> {
    return sendJson("POST", `${chat}/clear`, { conversation, upTo } satisfies ClearRequest, ClearResultSchema);
  },

  /** 退出永久群；退到不足 3 人时群自动解散。对已解散的群，这一步就是「删除群聊记录」。 */
  leaveGroup(group: string): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/group/leave`, { group });
  },

  async createCircle(name: string, key: string): Promise<Outcome<Circle>> {
    const request = CircleCreateRequestSchema.safeParse({ name, key } satisfies CircleCreateRequest);
    return request.success
      ? sendJson("POST", `${social}/circle/create`, request.data, CircleSchema)
      : invalidRequest();
  },

  respondCircle(circle: string, accept: boolean): Promise<Outcome<Circle>> {
    return sendJson("POST", `${social}/circle/respond`, { circle, accept } satisfies CircleRespondRequest, CircleSchema);
  },

  joinCircle(circle: string): Promise<Outcome<Circle>> {
    return sendJson("POST", `${social}/circle/join`, { circle } satisfies CircleRequest, CircleSchema);
  },

  leaveCircle(circle: string): Promise<Outcome<null>> {
    return sendJsonNoContent(`${social}/circle/leave`, { circle } satisfies CircleRequest);
  },

  async renameCircle(circle: string, name: string): Promise<Outcome<Circle>> {
    const request = CircleRenameRequestSchema.safeParse({ circle, name } satisfies CircleRenameRequest);
    return request.success
      ? sendJson("POST", `${social}/circle/rename`, request.data, CircleSchema)
      : invalidRequest();
  },

  setOpenness(circle: string, openness: Openness): Promise<Outcome<Circle>> {
    return sendJson("POST", `${social}/circle/openness`, { circle, openness } satisfies CircleOpennessRequest, CircleSchema);
  },

  nearbyCircles(): Promise<Outcome<Circle[]>> {
    return getJson(`${social}/circle/nearby`, NearbyCirclesSchema);
  },
};
