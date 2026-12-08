import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../ahc.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));

export const manifestBytes = await readFile(new URL("../tools.json", import.meta.url));
export const manifest = JSON.parse(manifestBytes);
export const pairingPath = "/api/v1/identity/agent/pair";
export const toolsPath = "/api/v1/agent/tools";

export function makeToken() {
  return randomBytes(32).toString("base64url");
}

export function json(body, status = 200) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}

async function readOptional(path, encoding) {
  try {
    return await readFile(path, encoding);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function fakeCli(t, {
  routes = {},
  cache = manifestBytes,
  token = makeToken(),
  settings = {},
  profile = { version: 1, card: {}, items: [] },
  audit = () => {},
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "ahc-cli-test-"));
  const home = join(root, "home");
  const ahcHome = join(root, "agent");
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;

    const url = new URL(req.url, "http://127.0.0.1");
    const request = { method: req.method, url, headers: req.headers, body };
    requests.push(request);

    const route = routes[url.pathname];
    const result = typeof route === "function" ? await route(request) : route;
    const reply = result ?? (url.pathname === toolsPath
      ? { status: 200, contentType: "application/json", body: manifestBytes }
      : json({ kind: "NotFound", what: url.pathname }, 404));
    res.writeHead(reply.status, reply.contentType ? { "Content-Type": reply.contentType } : {});
    res.end(reply.body);
  });
  const close = async () => {
    if (!server.listening) return;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  };
  t.after(async () => {
    try {
      await close();
    } finally {
      // Windows：MCP 子进程退出时可能还在写本地文件，删除目录偶发 ENOTEMPTY，稍等重试。
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  await mkdir(home);
  await mkdir(ahcHome);
  const writeState = (name, value) => writeFile(join(ahcHome, name), value);
  const readState = (name, encoding = "utf8") => readOptional(join(ahcHome, name), encoding);
  await writeState("settings.json", JSON.stringify({ server: baseUrl, ...settings }));
  if (token !== null) await writeState("token", token);
  if (cache !== null) await writeState("tools.json", cache);
  if (profile !== null) {
    await writeState("profile.json", typeof profile === "string" ? profile : JSON.stringify(profile));
  }

  const run = async (args, { gateInterval, processTimeout = 10_000, closeStdout = false } = {}) => {
    const env = { ...process.env };
    const isolatedNames = new Set([
      "AHC_GATE_INTERVAL_MS", "AHC_HOME", "HOME", "USERPROFILE",
      "NODE_OPTIONS", "NODE_USE_ENV_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
    ]);
    for (const name of Object.keys(env)) {
      if (isolatedNames.has(name.toUpperCase())) delete env[name];
    }
    Object.assign(env, { HOME: home, USERPROFILE: home, AHC_HOME: ahcHome });
    if (gateInterval !== undefined) env.AHC_GATE_INTERVAL_MS = String(gateInterval);

    let result;
    try {
      const running = exec(process.execPath, [cli, ...args], {
        cwd: repo,
        env,
        encoding: "utf8",
        timeout: processTimeout,
        windowsHide: true,
      });
      if (closeStdout) running.child.stdout.destroy();
      const { stdout, stderr } = await running;
      result = { code: 0, stdout, stderr };
    } catch (error) {
      if (!Number.isInteger(error.code)) {
        throw new Error("CLI process failed (" + (error.code ?? error.signal ?? "unknown") + ")");
      }
      result = { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
    await audit(result, await readState("journal.md"));
    return result;
  };

  return { baseUrl, home, ahcHome, requests, token, close, readState, writeState, run };
}
