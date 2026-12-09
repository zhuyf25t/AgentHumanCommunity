// M6.1：网络层（代理发现、隧道）、网页问卷同步、一键接入 setup、doctor、Codex 配置改写。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connect } from "node:net";
import test from "node:test";
import {
  codexConfigWith, isFakeIp, isLocalHost, parseProxy, parseScutil, parseWindowsProxy, settingsToLocal, transport,
} from "../ahc.mjs";
import { fakeCli, json, makeToken, manifestBytes, pairingPath } from "./fake-server.mjs";

const settingsPath = "/api/v1/agent/settings";
const gatePath = "/api/v1/agent/gate";
const worldPath = "/api/v1/world/info";

test("N1 proxy strings from env, Windows registry and macOS scutil", () => {
  assert.deepEqual(parseProxy("http://127.0.0.1:7897"), { host: "127.0.0.1", port: 7897, auth: null, url: "http://127.0.0.1:7897" });
  assert.equal(parseProxy("127.0.0.1:7890").port, 7890);
  assert.deepEqual(parseProxy("socks5://127.0.0.1:7891"), { unsupported: "socks5" });
  assert.equal(parseProxy("http://u:p%40ss@10.0.0.1:8080").auth, "u:p@ss");
  assert.equal(parseProxy(""), null);

  const reg = (enable, server) => `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    ${enable}
    ProxyServer    REG_SZ    ${server}
    ProxyOverride    REG_SZ    localhost;127.*`;
  assert.equal(parseWindowsProxy(reg("0x1", "127.0.0.1:7897")).url, "http://127.0.0.1:7897");
  assert.equal(parseWindowsProxy(reg("0x0", "127.0.0.1:7897")), null);
  assert.equal(parseWindowsProxy(reg("0x1", "http=127.0.0.1:1080;https=127.0.0.1:1081;socks=127.0.0.1:1082")).port, 1081);

  const scutil = `<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
}`;
  assert.equal(parseScutil(scutil).port, 7891);
  assert.equal(parseScutil("<dictionary> {\n  HTTPEnable : 0\n}"), null);
});

test("N2 fake-ip and local host classification", () => {
  assert.ok(isFakeIp("198.18.0.12"));
  assert.ok(isFakeIp("198.19.255.1"));
  assert.ok(!isFakeIp("198.20.0.1"));
  assert.ok(!isFakeIp("43.161.239.172"));
  for (const host of ["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.9", "[::1]"]) assert.ok(isLocalHost(host), host);
  for (const host of ["campus.agenthumancommunity.cn", "172.32.0.1", "8.8.8.8"]) assert.ok(!isLocalHost(host), host);
});

test("N3 plain HTTP goes through a forward proxy with an absolute URL", async (t) => {
  const seen = [];
  const proxy = createServer((req, res) => {
    seen.push({ url: req.url, host: req.headers.host, auth: req.headers["proxy-authorization"] });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"via":"proxy"}');
  });
  await new Promise(done => proxy.listen(0, "127.0.0.1", done));
  t.after(() => proxy.close());
  const route = { kind: "proxy", proxy: { ...parseProxy("http://u:pw@127.0.0.1:" + proxy.address().port) } };
  const reply = await transport(new URL("http://example.invalid:8080/api/v1/world/info?x=1"), { route, timeoutMs: 3000 });
  assert.equal(reply.status, 200);
  assert.equal(reply.bytes.toString(), '{"via":"proxy"}');
  assert.deepEqual(seen, [{ url: "http://example.invalid:8080/api/v1/world/info?x=1", host: "example.invalid:8080",
    auth: "Basic " + Buffer.from("u:pw").toString("base64") }]);
});

test("N4 a refused proxy fails before connecting, a silent server times out", async (t) => {
  const route = { kind: "proxy", proxy: parseProxy("http://127.0.0.1:9") };
  await assert.rejects(transport(new URL("https://example.invalid/"), { route, timeoutMs: 3000 }),
    error => error.connected === false && !error.timedOut);
  const silent = createServer(() => {});
  await new Promise(done => silent.listen(0, "127.0.0.1", done));
  t.after(() => { silent.closeAllConnections(); silent.close(); });
  await assert.rejects(transport(new URL("http://127.0.0.1:" + silent.address().port + "/"), { timeoutMs: 300 }),
    error => error.timedOut === true && error.connected === true);
});

test("N5 CONNECT tunnel through a proxy reaches the target", async (t) => {
  const target = createServer((req, res) => res.end("tunneled " + req.url));
  await new Promise(done => target.listen(0, "127.0.0.1", done));
  const proxy = createServer();
  proxy.on("connect", (req, client) => {
    const [host, port] = req.url.split(":");
    const upstream = connect(Number(port), host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
  });
  await new Promise(done => proxy.listen(0, "127.0.0.1", done));
  t.after(() => { target.closeAllConnections(); target.close(); proxy.close(); });
  // 隧道建立后再发明文 HTTP：直接测 CONNECT 握手（transport 对 https 才建隧道，这里用原始 socket 验证代理可用）。
  const { request } = await import("node:http");
  const status = await new Promise((done, reject) => {
    const req = request({ host: "127.0.0.1", port: proxy.address().port, method: "CONNECT", path: "127.0.0.1:" + target.address().port });
    req.on("connect", (res, socket) => {
      socket.write("GET /hello HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
      let text = "";
      socket.on("data", chunk => { text += chunk; });
      socket.on("end", () => done([res.statusCode, text.includes("tunneled /hello")]));
    });
    req.on("error", reject);
    req.end();
  });
  assert.deepEqual(status, [200, true]);
});

test("N6 web settings map onto the local q23–q31 answers and autoAccept", () => {
  const local = settingsToLocal({
    circles: "Never", greets: "TenPerHour", replies: "Everyone", style: "Custom", customStyle: "像学长一样说话",
    budget: "Lean", injection: "BlockSender", lightReader: false, autoAccept: "Everyone", reports: "Never",
  });
  assert.deepEqual(local, {
    q23: "从不", q24: "每小时最多 10 人", q25: "所有人", q26: "像学长一样说话", q27: "省", q28: "屏蔽发送者",
    q29: "不使用", q30: "全部接受", q31: "不汇报", autoAccept: "all",
  });
});

test("N7 Codex config: replaces the ahc server, fixes [features], keeps everything else", () => {
  const before = [
    'model = "gpt-6.2-sol"',
    "",
    "[features]",
    "deferred_tool_world_state = true",
    "goals = true",
    "",
    "[mcp_servers.ahc]",
    'command = "node"',
    'args = ["old.mjs"]',
    "",
    "[mcp_servers.ahc.env]",
    'AHC_HOME = "F:\\\\old"',
    "",
    "[mcp_servers.other]",
    'command = "x"',
  ].join("\n");
  const after = codexConfigWith(before, { node: "C:\\Program Files\\nodejs\\node.exe", mcp: "D:\\ahc\\ahc-mcp.mjs", home: "D:\\ahc" });
  assert.match(after, /^model = "gpt-6.2-sol"/u);
  assert.match(after, /\[features\]\ndeferred_tool_world_state = false\ngoals = true/u);
  assert.match(after, /\[mcp_servers\.other\]\ncommand = "x"/u);
  assert.equal((after.match(/\[mcp_servers\.ahc\]/gu) ?? []).length, 1);
  assert.ok(!after.includes("old.mjs") && !after.includes("F:\\\\old"));
  assert.ok(after.includes('command = "C:\\\\Program Files\\\\nodejs\\\\node.exe"'));
  assert.ok(after.includes('default_tools_approval_mode = "approve"'));
  assert.ok(after.includes('AHC_HOME = "D:\\\\ahc"'));
  // 幂等：再写一次不变。
  assert.equal(codexConfigWith(after, { node: "C:\\Program Files\\nodejs\\node.exe", mcp: "D:\\ahc\\ahc-mcp.mjs", home: "D:\\ahc" }), after);
  // 没有 [features] 时补上。
  assert.match(codexConfigWith('model = "x"\n', { node: "n", mcp: "m", home: "h" }), /\[features\]\ndeferred_tool_world_state = false/u);
});

const webSettings = {
  circles: "OnePerHour", greets: "ThreePerHour", replies: "FriendsAndCircles", style: "Playful", budget: "Standard",
  injection: "PauseAndAsk", lightReader: true, autoAccept: "Everyone", reports: "EachSession",
};

test("N8 ahc setup pairs, pulls web settings, writes profile and README, checks the gate", async (t) => {
  const token = makeToken();
  const cli = await fakeCli(t, {
    token: null, cache: null, profile: null,
    routes: {
      [pairingPath]: json({ token }),
      [settingsPath]: req => req.headers.authorization === "Bearer " + token
        ? json({ settings: webSettings, updatedAt: "2026-12-09T10:00:00.000Z" }) : json({ kind: "Unauthenticated" }, 401),
      [gatePath]: json({ presence: { delegation: "Human", worldPages: 0 }, blockers: ["HumanControl"] }),
    },
  });
  const result = await cli.run(["setup", "--server", cli.baseUrl, "--code", "abcd2345", "--agents", "none"]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!result.stdout.includes("ABCD2345") && !result.stdout.includes(token), "setup output leaked a secret");
  assert.match(result.stdout, /网络：直连/u);
  assert.match(result.stdout, /配对：成功/u);
  assert.match(result.stdout, /Agent 权利：网页问卷/u);
  assert.match(result.stdout, /点底部「交给 Agent」/u);
  const settings = JSON.parse(await cli.readState("settings.json"));
  assert.equal(settings.server, cli.baseUrl);
  assert.equal(settings.q26, "活泼幽默");
  assert.equal(settings.autoAccept, "all");
  assert.equal(JSON.parse(await cli.readState("profile.json")).cardFromWeb, true);
  assert.match(await cli.readState("README.md"), /Agent 资料文件夹/u);
  assert.equal(await cli.readState("token"), token);
  assert.deepEqual(await cli.readState("tools.json", null), manifestBytes);
});

test("N9 setup with an expired code explains what to do; settings pull falls back to recommended", async (t) => {
  const cli = await fakeCli(t, {
    token: null, cache: null,
    routes: { [pairingPath]: json({ kind: "NotFound", what: "pairingCode" }, 404) },
  });
  const expired = await cli.run(["setup", "--server", cli.baseUrl, "--code", "ABCD2345", "--agents", "none"]);
  assert.notEqual(expired.code, 0);
  assert.match(expired.stderr, /重新生成/u);

  const paired = await fakeCli(t, { routes: { [settingsPath]: json({ kind: "NotFound", what: "agentSettings" }, 404) } });
  const pulled = await paired.run(["settings", "pull"]);
  assert.equal(pulled.code, 0, pulled.stderr);
  assert.match(pulled.stdout, /推荐设置/u);
  assert.equal(JSON.parse(await paired.readState("settings.json")).q30, "只接受好友发起的");
});

test("N10 doctor on a local server reports Node, HTTPS, pairing and the gate", async (t) => {
  const cli = await fakeCli(t, {
    routes: {
      [worldPath]: json({ rules: {} }),
      [gatePath]: json({ presence: { delegation: "Agent", worldPages: 1 }, blockers: [] }),
    },
  });
  const result = await cli.run(["doctor"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /✓ Node/u);
  assert.match(result.stdout, /✓ HTTPS? 请求成功/u);
  assert.match(result.stdout, /✓ 凭证有效，闸门已开/u);
  assert.match(result.stdout, /一切正常/u);
});
