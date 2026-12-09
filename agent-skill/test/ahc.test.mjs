import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildRequest } from "../ahc.mjs";
import { fakeCli, json, makeToken, manifest, manifestBytes, pairingPath, toolsPath } from "./fake-server.mjs";

const accountId = "2a820eee-7500-4a50-b852-232fd2e2291f";
const conversation = "6fe3ff9d-e13a-4788-a33b-67d25bbe4f5f";
const key = "2ddfec44-ae5b-419d-a667-dca1cf97cb03";
const lookPath = "/api/v1/agent/look";
const cardPutPath = "/api/v1/profile/card";
const sendPath = "/api/v1/agent/act";
const gatePath = "/api/v1/agent/gate";
const worldPath = "/api/v1/world/info";
const identityPath = "/api/v1/identity/me";
const card = {
  accountId,
  handle: "响应中的名片",
  face: { displayName: "星星", sprite: "Musician", bio: "名片正文不应写进日志", tags: [] },
};
const message = { action: { kind: "Say", to: conversation.slice(0, 8), text: "你好", key } };
const paused = { kind: "Paused", blockers: ["NoWorldPage", "HumanControl"] };
const secretValues = new Set();
const captured = new Map();

async function scenario(t, options = {}) {
  const id = t.name.split(" ")[0];
  const fixture = await fakeCli(t, {
    ...options,
    audit(result, journal) {
      const snapshots = captured.get(id) ?? [];
      snapshots.push({ stdout: result.stdout, stderr: result.stderr, journal: journal ?? "" });
      captured.set(id, snapshots);
    },
  });
  if (fixture.token) secretValues.add(fixture.token);
  return fixture;
}

function markPairingSecrets(token, code) {
  if (token) secretValues.add(token);
  secretValues.add(code);
  secretValues.add(code.trim().toUpperCase());
}

function doTool(fixture, name, args) {
  const command = ["do", name];
  if (args !== undefined) command.push(JSON.stringify(args));
  return fixture.run(command);
}

function assertBearer(request, token) {
  assert.ok(request.headers.authorization === "Bearer " + token, "incorrect Bearer credential");
}

function gate(blockers) {
  return { presence: { delegation: "Agent", worldPages: 1 }, blockers };
}

test("T1 pair normalizes the code and caches the manifest byte for byte", async (t) => {
  const code = "abcd2345";
  const token = makeToken();
  markPairingSecrets(token, code);
  const cli = await scenario(t, {
    routes: { [pairingPath]: json({ token }) },
    cache: null,
    token: null,
    settings: { server: "", answer23: "示例" },
  });
  const result = await cli.run(["pair", code, "--server", cli.baseUrl]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /已配对.*凭证已保存到/);
  assert.deepEqual(cli.requests.map(({ method, url }) => [method, url.pathname]), [
    ["POST", pairingPath], ["GET", toolsPath],
  ]);
  const [pair] = cli.requests;
  assert.equal(pair.headers["x-ahc-csrf"], "1");
  assert.match(pair.headers["content-type"], /^application\/json\b/);
  const pairBody = JSON.parse(pair.body);
  assert.deepEqual(Object.keys(pairBody), ["code"]);
  assert.ok(pairBody.code === code.toUpperCase(), "incorrect normalized pairing code");
  assert.ok(await cli.readState("token") === token, "incorrect saved credential");
  assert.deepEqual(JSON.parse(await cli.readState("settings.json")), { server: cli.baseUrl, answer23: "示例" });
  assert.deepEqual(await cli.readState("tools.json", null), manifestBytes);
  for (const output of [result.stdout, result.stderr]) {
    assert.ok(!output.includes(token), "full credential in pairing output");
  }
});

test("T2 an invalid pairing code exits 12 without writing a token", async (t) => {
  const code = "wxyz2345";
  markPairingSecrets(null, code);
  const cli = await scenario(t, {
    routes: { [pairingPath]: json({ kind: "NotFound", what: "pairingCode" }, 404) },
    cache: null,
    token: null,
  });
  const result = await cli.run(["pair", code]);
  assert.equal(result.code, 12);
  assert.ok(await cli.readState("token") === null, "failed pairing saved a token");
  assert.deepEqual(cli.requests.map(({ url }) => url.pathname), [pairingPath]);
});

test("T3 agent.look uses the published path and sends only Bearer authentication", async (t) => {
  const cli = await scenario(t, { routes: { [lookPath]: json(card) } });
  const result = await doTool(cli, "agent.look");
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), JSON.stringify(card, null, 2));
  assert.equal(cli.requests.length, 1);
  const [request] = cli.requests;
  assert.equal(request.method, "GET");
  assert.equal(request.url.pathname, lookPath);
  assertBearer(request, cli.token);
  assert.equal(request.headers["x-ahc-csrf"], undefined);
});

test("T4 agent.history uses query parameters and has no request body", async (t) => {
  const path = "/api/v1/agent/history";
  const cli = await scenario(t, { routes: { [path]: json([]) } });
  const result = await doTool(cli, "agent.history", { ref: conversation.slice(0, 8), limit: 5 });
  assert.equal(result.code, 0);
  assert.equal(cli.requests.length, 1);
  const [request] = cli.requests;
  assert.equal(request.method, "GET");
  assert.equal(request.url.pathname, path);
  assert.deepEqual(Object.fromEntries(request.url.searchParams), { ref: conversation.slice(0, 8), limit: "5" });
  assert.equal(request.body, "");
  assert.equal(request.headers["content-type"], undefined);
});

test("T5 agent.act attaches Bearer, CSRF, and JSON and prints an empty 204 as {}", async (t) => {
  const cli = await scenario(t, { routes: { [sendPath]: { status: 204 } } });
  const result = await doTool(cli, "agent.act", message);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), "{}");
  assert.equal(cli.requests.length, 1);
  const [request] = cli.requests;
  assert.equal(request.method, "POST");
  assert.equal(request.url.pathname, sendPath);
  assertBearer(request, cli.token);
  assert.equal(request.headers["x-ahc-csrf"], "1");
  assert.match(request.headers["content-type"], /^application\/json\b/);
  assert.deepEqual(JSON.parse(request.body), message);
});

test("T6 world.info does not send Authorization even with a local credential", async (t) => {
  const cli = await scenario(t, {
    cache: null,
    routes: { [worldPath]: json({ rules: {} }) },
  });
  const result = await doTool(cli, "world.info");
  assert.equal(result.code, 0);
  assert.deepEqual(cli.requests.map(({ method, url }) => [method, url.pathname]), [
    ["GET", toolsPath], ["GET", worldPath],
  ]);
  for (const request of cli.requests) assert.equal(request.headers.authorization, undefined);
  assert.deepEqual(await cli.readState("tools.json", null), manifestBytes);
});

test("T7 four usage errors exit 2 before sending any request", async (t) => {
  const cli = await scenario(t, { token: null });
  const unknown = await doTool(cli, "agent.atc");
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /agent\.act/);
  for (const [tool, args] of [
    ["profile.card", {}],
    ["world.info", { unexpected: 1 }],
    ["profile.card", { accountId }],
  ]) {
    assert.equal((await doTool(cli, tool, args)).code, 2, tool);
  }
  assert.equal(cli.requests.length, 0);
});

test("T8 423 reports both gate blockers and suggests wait-gate", async (t) => {
  const cli = await scenario(t, { routes: { [sendPath]: json(paused, 423) } });
  const result = await doTool(cli, "agent.act", message);
  assert.equal(result.code, 10);
  assert.deepEqual(JSON.parse(result.stdout), paused);
  assert.match(result.stderr, /人类没有打开世界页面且宽限期已过/);
  assert.match(result.stderr, /人类接管/);
  assert.match(result.stderr, /wait-gate/);
});

test("T9 429 shows retryAfterMs for RateLimited and handles Cooldown", async (t) => {
  const rateLimited = { kind: "RateLimited", retryAfterMs: 1500 };
  const cooldown = { kind: "Cooldown", until: "2099-12-01T00:00:00Z" };
  const replies = [rateLimited, cooldown];
  const cli = await scenario(t, { routes: { [sendPath]: () => json(replies.shift(), 429) } });
  const rate = await doTool(cli, "agent.act", message);
  assert.equal(rate.code, 11);
  assert.deepEqual(JSON.parse(rate.stdout), rateLimited);
  assert.match(rate.stderr, /请求过快.*1500.*毫秒/);
  const cooling = await doTool(cli, "agent.act", message);
  assert.equal(cooling.code, 11);
  assert.deepEqual(JSON.parse(cooling.stdout), cooldown);
  assert.match(cooling.stderr, /2099-12-01|毫秒/);
});

test("T10 other HTTP errors exit 12 and bound non-JSON output to 200 bytes", async (t) => {
  const token = makeToken();
  const noMp = { kind: "NotEnoughMp", required: 5, current: 1 };
  const longBody = "甲".repeat(100);
  const replies = [
    json({ kind: "Unauthenticated" }, 401),
    json(noMp, 422),
    { status: 500, contentType: "text/plain", body: longBody },
    { status: 500, contentType: "text/plain", body: "服务器误回显凭证 " + token },
  ];
  const cli = await scenario(t, { token, routes: { [sendPath]: () => replies.shift() } });
  const unauthorized = await doTool(cli, "agent.act", message);
  assert.equal(unauthorized.code, 12);
  assert.deepEqual(JSON.parse(unauthorized.stdout), { kind: "Unauthenticated" });
  assert.match(unauthorized.stderr, /重新配对/);

  const insufficient = await doTool(cli, "agent.act", message);
  assert.equal(insufficient.code, 12);
  assert.deepEqual(JSON.parse(insufficient.stdout), noMp);
  assert.match(insufficient.stderr, /NotEnoughMp/);

  const plain = await doTool(cli, "agent.act", message);
  assert.equal(plain.code, 12);
  assert.match(plain.stdout, /500/);
  assert.ok(plain.stdout.includes("甲".repeat(66)));
  assert.ok(!plain.stdout.includes("甲".repeat(67)));
  assert.equal((await doTool(cli, "agent.act", message)).code, 12);
});

test("T11 a closed server exits 13 with or without a cached manifest", async (t) => {
  const cli = await scenario(t, { cache: null });
  await cli.close();
  const missingCache = await doTool(cli, "world.info");
  assert.equal(missingCache.code, 13);
  assert.equal(await cli.readState("tools.json"), null);
  assert.equal(missingCache.stdout, "");
  assert.equal((await doTool(cli, "world.inof")).code, 13);

  await cli.writeState("tools.json", manifestBytes);
  const cached = await doTool(cli, "world.info");
  assert.equal(cached.code, 13);
  assert.equal(cached.stdout, "");
  assert.ok(cached.stderr.trim());
  assert.equal(cli.requests.length, 0);
});

// 做完问卷的本地资料（T12 只关心闸门原因，不应混入问卷提醒）。
const answered = {
  settings: { q30: "只接受好友发起的" },
  profile: { version: 1, card: { displayName: "青禾", sprite: "Gardener", bio: "", tags: [] }, items: [] },
};

test("T12 wait-gate reports AgentOffline twice and returns on its third poll", async (t) => {
  const blockers = [["AgentOffline"], ["AgentOffline"], []];
  const cli = await scenario(t, { routes: { [gatePath]: () => json(gate(blockers.shift())) }, ...answered });
  const result = await cli.run(["wait-gate"], { gateInterval: 50 });
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), gate([]));
  assert.deepEqual(cli.requests.map(({ method, url }) => [method, url.pathname]), [
    ["GET", gatePath], ["GET", gatePath], ["GET", gatePath],
  ]);
  for (const request of cli.requests) assertBearer(request, cli.token);
  const reasons = result.stderr.trim().split(/\r?\n/);
  assert.equal(reasons.length, 2);
  for (const reason of reasons) assert.match(reason, /你的凭证超过\s*60\s*秒没有发起请求/);
});

test("T13 wait-gate --timeout 1 exits 10 if the gate remains closed", async (t) => {
  const cli = await scenario(t, { routes: { [gatePath]: json(gate(["AgentOffline"])) } });
  const result = await cli.run(["wait-gate", "--timeout", "1"], { gateInterval: 50 });
  assert.equal(result.code, 10);
  assert.ok(cli.requests.length > 0);
  assert.ok(cli.requests.every(({ url }) => url.pathname === gatePath));
  assert.match(result.stderr, /你的凭证超过\s*60\s*秒没有发起请求/);
});

test("T14 normalized local-only text and keywords block all tested write tools", async (t) => {
  const entry = {
    id: "hobby-3", text: "Weekend Cello", keywords: ["University Orchestra"], scope: "local",
  };
  const text = "在 ＷＥＥＫｅｎｄ　Ｃｅｌｌｏ 排练";
  const keyword = "加入 ＵｎＩｖｅｒｓｉｔｙ　 ＯｒＣＨｅｓｔｒａ";
  const cli = await scenario(t, {
    profile: { version: 1, card: {}, items: [entry] },
    routes: {
      [sendPath]: json({}),
      [cardPutPath]: json({}),
    },
  });
  const writes = [
    ["agent.act", { action: { ...message.action, text } }],
    ["agent.act", { action: { ...message.action, text: keyword } }],
    ["agent.act", { action: { kind: "DrawCircle", name: text, key } }],
    ["agent.act", { action: { kind: "Ask", question: keyword, options: [] } }],
    ["agent.act", { action: { kind: "DrawCircle", name: "Weekend Cello", key } }],
  ];
  for (const [tool, args] of writes) {
    const result = await doTool(cli, tool, args);
    assert.equal(result.code, 14, tool);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /拒绝发送.*仅本地.*hobby-3/);
  }
  assert.equal(cli.requests.length, 0);

  for (const scope of ["public", "group", "direct"]) {
    await cli.writeState("profile.json", JSON.stringify({ version: 1, card: {}, items: [{ ...entry, scope }] }));
    assert.equal((await doTool(cli, "agent.act", { action: { ...message.action, text } })).code, 0, scope);
  }
  assert.equal(cli.requests.length, 3);
});

test("T15 missing or malformed profile warns once and still sends", async (t) => {
  const cli = await scenario(t, { profile: null, routes: { [sendPath]: json({}) } });
  const assertWarning = async () => {
    const result = await doTool(cli, "agent.act", message);
    assert.equal(result.code, 0);
    assert.equal(result.stderr.trim().split(/\r?\n/).length, 1);
    assert.match(result.stderr, /profile\.json/);
  };
  await assertWarning();
  await cli.writeState("profile.json", "{broken");
  await assertWarning();
  assert.equal(cli.requests.length, 2);
});

test("T16 pairing into two AHC_HOME directories keeps credentials isolated", async (t) => {
  const fixtures = [];
  for (const code of ["rstu2345", "mnop2345"]) {
    const token = makeToken();
    markPairingSecrets(token, code);
    const cli = await scenario(t, {
      cache: null,
      token: null,
      routes: { [pairingPath]: json({ token }), [identityPath]: json({ via: "Agent" }) },
    });
    assert.equal((await cli.run(["pair", code])).code, 0);
    fixtures.push({ cli, token });
  }
  for (const { cli, token } of fixtures) {
    assert.equal((await doTool(cli, "identity.me")).code, 0);
    const calls = cli.requests.filter(({ url }) => url.pathname === identityPath);
    assert.equal(calls.length, 1);
    assertBearer(calls[0], token);
    assert.ok(await cli.readState("token") === token, "stored credential was overwritten");
    await assert.rejects(access(join(cli.home, ".ahc")), { code: "ENOENT" });
  }
});

test("T16b --home puts credentials in the owner's folder instead of AHC_HOME", async (t) => {
  const token = makeToken();
  const code = "hjkl2345";
  markPairingSecrets(token, code);
  const cli = await scenario(t, {
    cache: null,
    token: null,
    routes: { [pairingPath]: json({ token }), [identityPath]: json({ via: "Agent" }) },
  });
  const folder = join(cli.home, "我的 Agent 资料");
  assert.equal((await cli.run(["pair", code, "--home", folder, "--server", cli.baseUrl])).code, 0);
  assert.equal(await readFile(join(folder, "token"), "utf8"), token);
  await assert.rejects(access(join(cli.ahcHome, "token")), { code: "ENOENT" });
  assert.equal((await cli.run(["look", "--home"])).code, 2);
});

test("T16c pair and wait-gate remind the Agent to ask the questionnaire until it is saved", async (t) => {
  const token = makeToken();
  const code = "qwer2345";
  markPairingSecrets(token, code);
  const cli = await scenario(t, {
    cache: null,
    token: null,
    routes: { [pairingPath]: json({ token }), [identityPath]: json({ via: "Agent" }), [gatePath]: json(gate([])) },
  });
  const paired = await cli.run(["pair", code]);
  assert.equal(paired.code, 0);
  assert.match(paired.stdout, /下一步：问卷还没同步：缺 名片.*Agent 权利.*ahc settings/);
  const open = await cli.run(["wait-gate"]);
  assert.equal(open.code, 0);
  assert.match(open.stderr, /提醒：问卷还没同步/);
  await cli.writeState("settings.json", JSON.stringify({ server: cli.baseUrl, ...answered.settings }));
  // 快速接入：名片沿用网页上的，不必在本地写 card。
  await cli.writeState("profile.json", JSON.stringify({ version: 1, cardFromWeb: true, items: [] }));
  assert.equal((await cli.run(["wait-gate"])).stderr, "");
});

test("T17 journal records exactly three metadata lines without request or response bodies", async (t) => {
  const sendReply = { body: "消息响应正文也不应写进日志" };
  const replies = [json(sendReply), json(paused, 423)];
  const cli = await scenario(t, { routes: { [lookPath]: json(card), [sendPath]: () => replies.shift() } });
  assert.equal((await doTool(cli, "agent.look")).code, 0);
  assert.equal((await doTool(cli, "agent.act", message)).code, 0);
  assert.equal((await doTool(cli, "agent.act", message)).code, 10);

  const journal = await cli.readState("journal.md");
  const entries = journal.trim().split(/\r?\n/);
  assert.equal(entries.length, 3);
  for (const entry of entries) {
    const [time] = entry.split(" | ");
    assert.equal(new Date(time).toISOString(), time);
  }
  assert.match(entries[0], / \| do agent\.look \| 200 \| 0 \| seq=-$/);
  assert.match(entries[1], / \| do agent\.act \| 200 \| 0 \| seq=-$/);
  assert.match(entries[2], / \| do agent\.act \| 423 \| 10 \| seq=-$/);
  for (const value of [message.action.text, card.face.bio, sendReply.body, "NoWorldPage", cli.token]) {
    assert.ok(!journal.includes(value), "journal contains request or response content");
  }
});

test("T18 audit every stdout, stderr, and journal snapshot from T1 through T17", () => {
  const expectedIds = Array.from({ length: 17 }, (_, index) => "T" + (index + 1)).flatMap(id => id === "T16" ? [id, "T16b", "T16c"] : [id]);
  assert.deepEqual([...captured.keys()], expectedIds);
  assert.ok(secretValues.size >= expectedIds.length, "expected the credentials and pairing codes from T1–T17");
  for (const [id, snapshots] of captured) {
    for (const [index, snapshot] of snapshots.entries()) {
      for (const [target, value] of Object.entries(snapshot)) {
        for (const secret of secretValues) {
          assert.ok(!value.includes(secret), id + " command " + (index + 1) + " leaked a secret to " + target);
        }
      }
    }
  }
});

function smallestInput(schema) {
  if (!schema) return {};
  if ("$ref" in schema) return smallestInput(manifest.$defs[schema.$ref.split("/").at(-1)]);
  if (schema.oneOf) return smallestInput(schema.oneOf[0]);
  if ("const" in schema) return schema.const;
  if (schema.enum) return schema.enum[0];
  switch (schema.type) {
    case "object":
      return Object.fromEntries((schema.required ?? []).map((name) => [name, smallestInput(schema.properties[name])]));
    case "array":
      return [];
    case "boolean":
      return false;
    case "integer":
    case "number":
      return 0;
    case "string":
      return schema.format === "uuid" ? accountId : "样例";
    default:
      assert.fail("unsupported input schema type: " + schema.type);
  }
}

test("T19 buildRequest assembles minimum valid inputs for every manifest tool", (t) => {
  const { tools } = manifest;
  assert.ok(tools.length > 0);
  const server = "http://127.0.0.1";
  const token = makeToken();
  for (const tool of tools) {
    const path = smallestInput(tool.input?.path);
    const query = smallestInput(tool.input?.query);
    const body = smallestInput(tool.input?.body);
    const built = buildRequest(tool, { ...path, ...query, ...body }, { server, token });
    assert.equal(built.method, tool.method, tool.name);
    assert.equal(built.url.origin, server, tool.name);
    assert.equal(built.url.pathname, tool.path.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(path[name])), tool.name);
    assert.deepEqual(Object.fromEntries(built.url.searchParams),
      Object.fromEntries(Object.entries(query).map(([name, value]) => [name, String(value)])), tool.name);
    const headers = new Headers(built.headers);
    assert.ok(headers.get("Authorization") === (tool.auth === "bearer" ? "Bearer " + token : null), tool.name);
    assert.equal(headers.get("X-AHC-CSRF"), tool.csrf ? "1" : null, tool.name);
    if (tool.input?.body) {
      assert.equal(headers.get("Content-Type"), "application/json", tool.name);
      assert.deepEqual(JSON.parse(built.body), body, tool.name);
    } else {
      assert.equal(headers.get("Content-Type"), null, tool.name);
      assert.equal(built.body, undefined, tool.name);
    }
  }
  const pathTool = { ...tools.find(t => t.name === "agent.look"), path: "/api/v1/example/{accountId}",
    input: { path: { properties: { accountId: {type:"string"} }, required: ["accountId"] } } };
  const encoded = buildRequest(pathTool, { accountId: "玩家/?# +" }, { server, token });
  assert.equal(encoded.url.pathname, "/api/v1/example/%E7%8E%A9%E5%AE%B6%2F%3F%23%20%2B");
  t.diagnostic("T19 tools checked=" + tools.length);
});

test("T20 agent.wait sends the cursor and timeout and leaves time for the response", async (t) => {
  const tool = manifest.tools.find(({ name }) => name === "agent.wait");
  const args = { after: 7, timeout: 25 };
  const cli = await scenario(t, { routes: { [tool.path]: json({ events: [], cursor: 7 }) } });
  const result = await doTool(cli, tool.name, args);
  assert.equal(result.code, 0);
  assert.deepEqual(Object.fromEntries(cli.requests[0].url.searchParams), { after: "7", timeout: "25" });
  assert.ok(buildRequest(tool, args, { server: cli.baseUrl, token: cli.token }).timeoutMs > 25_000);
});

test("T21 CLI imports only node: modules and has no agent-skill/package.json", async () => {
  const source = await readFile(new URL("../ahc.mjs", import.meta.url), "utf8");
  const pattern = /^\s*import\s+(?:[^"';]+?\s+from\s+)?(["'])([^"']+)\1|(?:\bimport|\brequire)\s*\(\s*(["'])([^"']+)\3/gm;
  const modules = [...source.matchAll(pattern)].map((match) => match[2] ?? match[4]);
  assert.ok(modules.length > 0);
  for (const module of modules) assert.ok(module.startsWith("node:"), "non-node: module: " + module);
  await assert.rejects(access(new URL("../package.json", import.meta.url)), { code: "ENOENT" });
});

test("T22 profile shows the card and shareable items with their scope but never local-only text", async (t) => {
  const cli = await fakeCli(t, {
    settings: { q26: "活泼幽默", q30: "只接受好友发起的" },
    profile: {
      version: 1,
      card: { displayName: "青禾", sprite: "Scholar", bio: "建筑系大三", tags: ["速写", "城市漫步"] },
      items: [
        { id: "i1", text: "周末去大礼堂画速写", scope: "public", keywords: [] },
        { id: "i2", text: "在准备作品集", scope: "direct", keywords: [] },
        { id: "i3", text: "住在七号楼三层", scope: "local", keywords: ["七号楼"] },
      ],
    },
  });
  const result = await cli.run(["profile"]);
  assert.equal(result.code, 0);
  assert.equal(cli.requests.length, 0);
  assert.match(result.stdout, /名片：青禾 · 建筑系大三 · 标签：速写、城市漫步/);
  assert.match(result.stdout, /\[公开\] 周末去大礼堂画速写/);
  assert.match(result.stdout, /\[私聊可说\] 在准备作品集/);
  assert.match(result.stdout, /另有 1 条「仅本地」/);
  assert.ok(!result.stdout.includes("七号楼"), "local-only text leaked");
  assert.match(result.stdout, /风格：活泼幽默；自动接受邀请：只接受好友发起的/);

  await cli.writeState("profile.json", JSON.stringify({ version: 1, cardFromWeb: true, items: [] }));
  const web = await cli.run(["profile"]);
  assert.match(web.stdout, /沿用主人在网页/);
  assert.match(web.stdout, /主人没填/);
});
