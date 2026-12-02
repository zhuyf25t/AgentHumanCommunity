import { expect, test, type APIRequestContext, type BrowserContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  ActorSchema, CircleSchema, CommandErrorSchema, GroupSchema, PairingCodeIssuedSchema,
  RelationsSchema, RequestsSchema, ServerFrameSchema, type ServerFrame,
} from "../src/infrastructure/contract";
import {
  getApiV1AgentLook200Response, postApiV1IdentityAgentPair200Response,
  postApiV1SocialGroupRespond200Response,
} from "../src/generated/validators";

const api = "/api/v1/";
const csrf = { "X-AHC-CSRF": "1" };

test.use({ trace: "off" });

async function post(request: APIRequestContext, path: string, data?: object, status = 200) {
  const response = await request.post(api + path, { data, headers: csrf });
  expect(response.status(), `POST ${path}`).toBe(status);
  return response;
}

async function get(request: APIRequestContext, path: string) {
  const response = await request.get(api + path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return response.json();
}

async function join(context: BrowserContext) {
  const handle = "block059_" + randomBytes(5).toString("hex");
  const registration = await post(context.request, "identity/register", {
    handle, email: handle + "@example.invalid", password: randomUUID(),
  });
  const { account } = ActorSchema.parse(await registration.json());
  const page = await context.newPage();
  expect((await page.goto(api + "world/info"))?.status()).toBe(200);
  const frames: ServerFrame[] = [];
  const invalid: string[] = [];
  page.on("websocket", socket => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      try {
        frames.push(ServerFrameSchema.parse(JSON.parse(payload)));
      } catch {
        invalid.push("收到不符合 ServerFrame 契约的帧");
      }
    });
  });
  // This same-origin page opens only the test socket. Chromium answers protocol pings.
  await page.evaluateHandle(() => {
    const url = new URL("/ws", location.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(url);
  });
  const welcome = () => frames.find(frame => frame.kind === "Welcome");
  await expect.poll(() => welcome()?.role, { message: "真实 /ws 返回 Welcome" }).toBe("Pilot");
  return { account, request: context.request, frames, invalid, welcome: welcome()! };
}

test("059 A5 屏蔽后 AgentView 标记 Blocked、真实 Roster 保留对方，永久群及表决邀请被阻止", async ({ browser, playwright, baseURL }) => {
  test.setTimeout(160_000);
  const origin = process.env.AHC_059_A5_ORIGIN ?? baseURL;
  expect(origin, "真实后端的同源地址").toBeTruthy();
  const contexts: BrowserContext[] = [];
  const agent = await playwright.request.newContext({ baseURL: origin });

  try {
    async function player() {
      const context = await browser.newContext({ baseURL: origin });
      contexts.push(context);
      return join(context);
    }

    const owner = await player();
    const blocker = await player();
    const firstVoter = await player();
    const secondVoter = await player();
    const voters = [firstVoter, secondVoter];

    // Join the same circle before applying the block so the blocker is a ballot candidate.
    const created = CircleSchema.parse(await (await post(owner.request, "social/circle/create", {
      name: "屏蔽验收圈", key: randomUUID(),
    })).json());
    let forming = created;
    for (const member of [blocker, ...voters]) {
      forming = CircleSchema.parse(await (await post(member.request, "social/circle/respond", {
        circle: created.id, accept: true,
      })).json());
      expect(forming.members, "接受后在圈内，成为表决候选人").toContain(member.account.id);
    }
    expect(forming.phase.kind).toBe("Forming");

    await test.step("屏蔽者的 AgentView 从 Stranger 变为 Blocked，服务端连续 Roster 仍包含对方", async () => {
      const issued = await post(blocker.request, "identity/pairing-code");
      const pairing = PairingCodeIssuedSchema.safeParse(await issued.json());
      if (!pairing.success) throw new Error("配对码响应不符合契约");
      const paired = await post(agent, "identity/agent/pair", { code: pairing.data.code })
        .catch(() => { throw new Error("Agent 配对失败"); });
      const credential = postApiV1IdentityAgentPair200Response.safeParse(await paired.json());
      if (!credential.success) throw new Error("Agent 凭证响应不符合契约");
      const { token } = credential.data;
      expect((await agent.storageState()).cookies).toHaveLength(0);
      await post(blocker.request, "world/delegation", { delegation: "Agent" });

      async function tie() {
        const response = await agent.get(api + "agent/look", {
          headers: { Authorization: "Bearer " + token },
        }).catch(() => { throw new Error("Agent look 请求失败"); });
        expect(response.status(), "屏蔽者使用独立 Agent 凭证观察").toBe(200);
        const view = getApiV1AgentLook200Response.parse(await response.json());
        return view.nearby.find(peer => peer.handle === owner.account.handle)?.tie;
      }

      const rosterContainsOwner = (frame: ServerFrame) => frame.kind === "Roster"
        && frame.avatars.some(avatar => avatar.accountId === owner.account.id);
      await expect.poll(() => blocker.frames.some(rosterContainsOwner)).toBe(true);
      expect(await tie()).toBe("Stranger");
      await post(blocker.request, "social/block", { other: owner.account.id }, 204);
      expect(await tie()).toBe("Blocked");

      const afterBlock = blocker.frames.length;
      const rosters = () => blocker.frames.slice(afterBlock).filter(frame => frame.kind === "Roster");
      await expect.poll(() => rosters().length, { message: "屏蔽后收取三帧新 Roster" }).toBeGreaterThanOrEqual(3);
      expect(rosters().every(rosterContainsOwner)).toBe(true);
      expect(blocker.frames.slice(afterBlock).some(frame => frame.kind === "Gone" && frame.account === owner.account.id)).toBe(false);
      console.log(`059 A5 AgentView tie=Stranger→Blocked, real /ws post-block Roster ${rosters().length}/${rosters().length} include blocked avatar`);
      // Keep the blocker present as a human while the circle settles for two minutes.
      await post(blocker.request, "world/delegation", { delegation: "Human" });
    });

    await test.step("已在圈内的屏蔽者收不到永久群表决，其他成员正常投票成立群", async () => {
      const settled = async () => RelationsSchema.parse(await get(owner.request, "social/relations"))
        .circles.find(circle => circle.id === created.id);
      await expect.poll(async () => (await settled())?.phase.kind, {
        timeout: (owner.welcome.info.rules.formingSec + 12) * 1_000,
        intervals: [1_000],
        message: "真实后端按规则把圈凝固为黄圈",
      }).toBe("Settled");
      expect((await settled())?.members).toContain(blocker.account.id);

      const group = GroupSchema.parse(await (await post(owner.request, "social/circle/save-as-group", {
        circle: created.id, name: "屏蔽验收群",
      })).json());
      expect(group.phase.kind).toBe("Voting");
      async function pending(request: APIRequestContext) {
        const { pending } = RequestsSchema.parse(await get(request, "social/requests"));
        return pending.find(invite => invite.from === owner.account.id
          && invite.subject.kind === "ToGroup" && invite.subject.group === group.id);
      }
      expect(await pending(blocker.request)).toBeUndefined();
      for (const voter of voters) {
        expect(await pending(voter.request)).toMatchObject({ to: voter.account.id, expiresAt: expect.any(String) });
      }
      const forgedVote = await post(blocker.request, "social/group/respond", { group: group.id, accept: true }, 404);
      expect(CommandErrorSchema.parse(await forgedVote.json())).toEqual({ kind: "NotFound", what: "invitation" });

      let formed = group;
      for (const voter of voters) {
        const response = await post(voter.request, "social/group/respond", { group: group.id, accept: true });
        formed = postApiV1SocialGroupRespond200Response.parse(await response.json());
      }
      expect(formed.phase.kind).toBe("Active");
      expect(new Set(formed.members)).toEqual(new Set([owner, ...voters].map(player => player.account.id)));
      console.log("059 A5 group ballot: blocker was a circle member, received no invitation and got 404 on response; two eligible voters formed the group");

      const direct = await post(owner.request, "social/group/invite", { group: group.id, to: blocker.account.id }, 403);
      expect(CommandErrorSchema.parse(await direct.json())).toEqual({ kind: "Forbidden", reason: "blocked" });
      expect(await pending(blocker.request)).toBeUndefined();
      expect([owner, blocker, ...voters].flatMap(player => player.invalid)).toEqual([]);
      console.log("059 A5 active group invitation: HTTP 403 Forbidden(blocked), no pending invite");
    });
  } finally {
    await Promise.all([...contexts.map(context => context.close()), agent.dispose()]);
  }
});
