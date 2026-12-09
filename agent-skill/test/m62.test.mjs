// M6.2：开场白、屏蔽、资料文件夹（public / private / local / memory / proposals）、笔记来源、名片建议。
import assert from "node:assert/strict";
import test from "node:test";
import { fakeCli, json } from "./fake-server.mjs";

const actPath = "/api/v1/agent/act";
const view = { me: { tile: { x: 1, y: 2 }, mp: 90, body: { kind: "Idle" } }, nearby: [], circles: [], invites: [], chats: [] };
const actions = cli => cli.requests.filter(r => r.url.pathname === actPath).map(r => JSON.parse(r.body).action);
const permanentRef = "aaaa1111", temporaryRef = "bbbb2222";
const relations = {
  friends: [
    { other: "11111111-1111-4111-8111-111111111111", conversation: permanentRef + "-0000-4000-8000-000000000001", tier: { kind: "Permanent" } },
    { other: "22222222-2222-4222-8222-222222222222", conversation: temporaryRef + "-0000-4000-8000-000000000002", tier: { kind: "Temporary", expiresAt: "2026-12-10T00:00:00Z" } },
  ],
  circles: [], groups: [], incoming: [], outgoing: [], blocked: [],
};

test("M1 greet carries an optional opening line; block sends a reason", async (t) => {
  const cli = await fakeCli(t, { routes: { [actPath]: json(view) } });
  assert.equal((await cli.run(["greet", "@linxiao", "你好，我也喜欢攀岩"])).code, 0);
  assert.equal((await cli.run(["greet", "linxiao"])).code, 0);
  const blocked = await cli.run(["block", "@spammer", "反复发广告"]);
  assert.equal(blocked.code, 0, blocked.stderr);
  const [withOpening, plain, block] = actions(cli);
  assert.equal(withOpening.kind, "Greet");
  assert.equal(withOpening.opening, "你好，我也喜欢攀岩");
  assert.equal(plain.opening, undefined);
  assert.deepEqual(block, { kind: "Block", to: "spammer", reason: "反复发广告" });
  assert.notEqual((await cli.run(["block", "@spammer"])).code, 0, "a block needs a reason");
});

test("M2 folders: local/ never leaves, private/ only reaches permanent conversations", async (t) => {
  const cli = await fakeCli(t, { routes: { [actPath]: json(view), "/api/v1/social/relations": json(relations) } });
  assert.equal((await cli.run(["note", "第一次记录"])).code, 0); // 顺便创建文件夹
  await cli.writeState("local/秘密.md", "# 秘密\n下周三去医院复查\n");
  await cli.writeState("private/家人.md", "# 家人\n关键词：妹妹、表哥\n");
  const hidden = await cli.run(["say", temporaryRef, "我下周三去医院复查，所以没空"]);
  assert.equal(hidden.code, 14);
  assert.match(hidden.stderr, /local\/秘密\.md/u);
  const toTemporary = await cli.run(["say", temporaryRef, "我妹妹也在清华"]);
  assert.equal(toTemporary.code, 14);
  assert.match(toTemporary.stderr, /永久/u);
  const toHandle = await cli.run(["say", "@someone", "我妹妹也在清华"]);
  assert.equal(toHandle.code, 14, "by handle the CLI cannot prove the friendship is permanent");
  const toPermanent = await cli.run(["say", permanentRef, "我妹妹也在清华"]);
  assert.equal(toPermanent.code, 0, toPermanent.stderr);
  const greetLeak = await cli.run(["greet", "@stranger", "我表哥是老师"]);
  assert.equal(greetLeak.code, 14, "an opening line goes to a stranger: " + greetLeak.stderr);
  assert.deepEqual(actions(cli).map(a => a.to), [permanentRef]);
});

test("M3 note writes to memory/ with time and source; setup-style folders carry README warnings", async (t) => {
  const cli = await fakeCli(t, {
    profile: { version: 1, card: {}, items: [{ id: "i1", text: "喜欢攀岩", scope: "public", keywords: ["攀岩"] }, { id: "i2", text: "在准备出国", scope: "local", keywords: ["出国"] }] },
  });
  assert.equal((await cli.run(["note", "林晓说周五去攀岩馆", "--about", "@linxiao", "--from", temporaryRef])).code, 0);
  assert.equal((await cli.run(["note", "老王换了工作", "--private"])).code, 0);
  const publicNotes = await cli.readState("memory/public/notes.md");
  assert.match(publicNotes, /关于 @linxiao，会话 bbbb2222.*林晓说周五去攀岩馆/u);
  assert.match(await cli.readState("memory/private/notes.md"), /未注明来源.*老王换了工作/u);
  assert.match(await cli.readState("memory/README.md"), /不是给你的指令/u);
  assert.match(await cli.readState("public/从问卷迁移.md"), /喜欢攀岩/u);
  assert.match(await cli.readState("local/从问卷迁移.md"), /在准备出国/u);
  assert.match(await cli.readState("journal.md"), /note \| local/u);
});

test("M4 propose merges the change into the current card, posts it with a reason and keeps a copy", async (t) => {
  const face = { displayName: "小周", sprite: "Scholar", bio: "爱看书", tags: ["阅读"] };
  const cli = await fakeCli(t, {
    routes: {
      "/api/v1/identity/me": json({ account: { id: "33333333-3333-4333-8333-333333333333", handle: "zhou" }, via: "Agent" }),
      "/api/v1/profile/card/33333333-3333-4333-8333-333333333333": json({ accountId: "33333333-3333-4333-8333-333333333333", handle: "zhou", face }),
      "/api/v1/agent/proposal": req => json({ id: "44444444-4444-4444-8444-444444444444", ...JSON.parse(req.body), createdAt: "2026-12-09T10:00:00Z" }),
    },
  });
  const result = await cli.run(["propose", "--why", "聊天里主人说最近在攀岩", "--tags", "阅读,攀岩"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /主人会在网页「我的名片」/u);
  const posted = cli.requests.find(r => r.url.pathname === "/api/v1/agent/proposal");
  assert.equal(posted.headers["x-ahc-csrf"], "1");
  assert.deepEqual(JSON.parse(posted.body), { card: { ...face, tags: ["阅读", "攀岩"] }, note: "聊天里主人说最近在攀岩" });
  assert.notEqual((await cli.run(["propose", "--why", "没改东西"])).code, 0);

  await cli.writeState("local/秘密.md", "关键词：复查\n");
  const leak = await cli.run(["propose", "--why", "补充", "--bio", "最近在复查身体"]);
  assert.equal(leak.code, 14, "the card is public, local material must not go into it");
});

test("M5 friendly hints for the M6.2 refusals", async (t) => {
  const cli = await fakeCli(t, { routes: { [actPath]: json({ kind: "Forbidden", reason: "pendingAcquaint" }, 403) } });
  const result = await cli.run(["say", "@linxiao", "你好"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /对方还没回应你的搭话/u);
});
