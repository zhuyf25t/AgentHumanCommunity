import {
  AcquaintRequestSchema, HistorySchema, InboxSchema, InvitationSchema, MessageSchema, RelationsSchema, SendRequestSchema,
  type AcquaintRequest, type InboxEntry, type Invitation, type Message, type OtherRequest, type PromoteRequest,
  type ReadRequest, type Relations, type RespondRequest, type SendRequest,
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

  async acquaint(to: string, key: string): Promise<Outcome<Invitation>> {
    const request = AcquaintRequestSchema.safeParse({ to, key } satisfies AcquaintRequest);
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
};
