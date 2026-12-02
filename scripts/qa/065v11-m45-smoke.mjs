import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [origin, evidence] = process.argv.slice(2);
const driver = process.env.AHC_065_DRIVER_ROOT;
const require = createRequire(join(driver, "frontend/package.json"));
const { chromium } = require("playwright");
const { installWalkPageProbe } = await import(pathToFileURL(join(driver, "frontend/e2e/m45-qa-world-trace.ts")));
const browser = await chromium.launch({ channel: "chromium", headless: true,
  ignoreDefaultArgs: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] });
const hashHeader = (headers, name) => {
  const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return typeof value === "string" ? createHash("sha256").update(value.trim()).digest("hex") : undefined;
};
const save = (file, events) => writeFileSync(join(evidence, file), events.map(event => JSON.stringify(event)).join("\n") + "\n");
try {
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 500, height: 300 }, deviceScaleFactor: 1 });
  const handle = "smoke_" + randomUUID().slice(0, 8);
  const headers = { "X-AHC-CSRF": "1" };
  const response = await context.request.post("/api/v1/identity/register",
    { headers, data: { handle, email: handle + "@example.invalid", password: randomUUID() } });
  if (!response.ok()) throw new Error("Smoke registration failed, HTTP " + response.status());
  const { account: { id: accountId } } = await response.json();
  await installWalkPageProbe(context);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const sockets = new Map();
  const records = [];
  const assets = new Set();
  page.on("request", request => assets.add(new URL(request.url()).pathname));
  function record(event, socket, timestamp, fields) {
    const conn = sockets.get(socket);
    records.push({ source: "chromium", event, socket, accountId, connKey: conn.key, acceptHash: conn.accept,
      monoMs: timestamp * 1000, wallMs: conn.offset + timestamp * 1000, ...fields });
  }
  cdp.on("Network.webSocketCreated", event => {
    if (new URL(event.url).pathname === "/ws") sockets.set(event.requestId, { seq: 0, walks: 0 });
  });
  cdp.on("Network.webSocketWillSendHandshakeRequest", event => {
    const socket = sockets.get(event.requestId);
    if (!socket) return;
    socket.offset = (event.wallTime - event.timestamp) * 1000;
    socket.key = hashHeader(event.request.headers, "sec-websocket-key");
  });
  cdp.on("Network.webSocketHandshakeResponseReceived", event => {
    const socket = sockets.get(event.requestId);
    if (!socket) return;
    socket.accept = hashHeader(event.response.headers, "sec-websocket-accept");
    record("ws-open", event.requestId, event.timestamp, { status: event.response.status });
  });
  cdp.on("Network.webSocketFrameSent", event => {
    const socket = sockets.get(event.requestId);
    if (!socket || event.response.opcode !== 1) return;
    const frame = JSON.parse(event.response.payloadData);
    if (frame.kind === "Walk") record("walk-send", event.requestId, event.timestamp, { dir: frame.dir, walkSeq: ++socket.walks });
  });
  cdp.on("Network.webSocketFrameReceived", event => {
    const socket = sockets.get(event.requestId);
    if (!socket || event.response.opcode !== 1) return;
    const frame = JSON.parse(event.response.payloadData);
    if (frame.kind === "Status") record("status-recv", event.requestId, event.timestamp,
      { statusSeq: ++socket.seq, tile: frame.self.avatar.tile, facing: frame.self.avatar.facing });
  });
  await cdp.send("Network.enable");
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector('[data-testid="connection-state"]')?.textContent === "已连接");
  await page.getByTestId("world-canvas").waitFor();
  const teleported = await context.request.post("/api/v1/world/teleport", { headers, data: { target: { x: 66, y: 5 } } });
  if (!teleported.ok()) throw new Error("Smoke teleport failed, HTTP " + teleported.status());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector('[data-testid="minimap-coords"]')?.textContent === "(66, 5)");
  await page.keyboard.down("s");
  await page.waitForTimeout(620);
  await page.keyboard.up("s");
  await page.waitForTimeout(700);
  const handled = await page.evaluate(() => window.qaWorldPage.statuses);
  if (records.filter(event => event.event === "walk-send").length < 2 || !handled.length) throw new Error("No active smoke measurement");
  if ([...assets].some(resource => resource.startsWith("/src/"))) throw new Error("Direct package smoke requested a development module");
  save("a6-chromium-trace.jsonl", records);
  save("a6-page-trace.jsonl", handled);
  writeFileSync(join(evidence, "smoke.json"), JSON.stringify({ origin, chromium: browser.version(),
    assetEntry: [...assets].find(resource => resource.startsWith("/assets/index-")), walks: records.filter(event => event.event === "walk-send").length }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
