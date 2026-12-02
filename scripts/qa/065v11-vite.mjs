import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const maxMessageBytes = 4 * 1024 * 1024;
const observedKinds = /"kind"\s*:\s*"(?:Welcome|Status)"/;

function timestamp() {
  const monoMs = performance.now();
  return { wallMs: performance.timeOrigin + monoMs, monoMs };
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function frameAt(chunk) {
  if (chunk.length < 2) return;
  let offset = 2;
  let size = chunk[1] & 0x7f;
  if (size === 126) {
    if (chunk.length < 4) return;
    size = chunk.readUInt16BE(2);
    offset = 4;
  } else if (size === 127) {
    if (chunk.length < 10) return;
    const largeSize = chunk.readBigUInt64BE(2);
    if (largeSize > BigInt(maxMessageBytes)) throw new Error('frame-size');
    size = Number(largeSize);
    offset = 10;
  }
  if ((chunk[0] & 0x70) || (chunk[1] & 0x80)) throw new Error('frame-flags');
  if (chunk.length < offset + size) return;
  return {
    final: Boolean(chunk[0] & 0x80),
    opcode: chunk[0] & 0x0f,
    body: chunk.subarray(offset, offset + size),
    rest: chunk.subarray(offset + size),
  };
}

class ConnectionWrites {
  #publish;
  #connKey;
  #acceptHash;
  #responseSeen = false;
  #stopped = false;
  #pending = Buffer.alloc(0);
  #partial;
  #statusSeq = 0;

  constructor(connKey, publish) {
    this.#connKey = connKey;
    this.#publish = publish;
  }

  #write(event, at, data = {}) {
    this.#publish({ source: 'vite', event, connKey: this.#connKey, acceptHash: this.#acceptHash, ...at, ...data });
  }

  #upgrade(chunk, at) {
    this.#responseSeen = true;
    // Vite's bundled http-proxy writes the whole HTTP response header as its first string.
    if (typeof chunk !== 'string' || !chunk.endsWith('\r\n\r\n')) throw new Error('upgrade-header');
    const responseCode = Number(/^HTTP\/1\.[01] (\d{3})[ \r]/.exec(chunk)?.[1]);
    if (!Number.isInteger(responseCode)) throw new Error('upgrade-status');
    if (responseCode !== 101) {
      this.#write('upgrade', at, { responseCode });
      this.#stopped = true;
      return;
    }
    const accept = /^sec-websocket-accept:\s*([^\r\n]+)/im.exec(chunk)?.[1].trim();
    if (!accept) throw new Error('missing-accept-key');
    this.#acceptHash = digest(accept);
    this.#write('upgrade', at, { responseCode });
  }

  #message(opcode, body, at) {
    if (opcode !== 1) return;
    const text = body.toString('utf8');
    if (!observedKinds.test(text)) return;
    let frame;
    try { frame = JSON.parse(text); } catch { throw new Error('frame-json'); }
    if (frame.kind === 'Welcome') {
      if (!['Pilot', 'Occupied', 'Monitor'].includes(frame.role)) throw new Error('welcome-shape');
      this.#write('welcome-write', at, { role: frame.role });
    }
    if (frame.kind === 'Status') {
      const { accountId, tile, facing } = frame.self?.avatar ?? {};
      if (typeof accountId !== 'string' || !Number.isInteger(tile?.x) || !Number.isInteger(tile?.y) ||
          !['N', 'E', 'S', 'W'].includes(facing)) throw new Error('status-shape');
      this.#write('status-write', at, {
        statusSeq: ++this.#statusSeq,
        accountId,
        tile: { x: tile.x, y: tile.y },
        facing,
      });
    }
  }

  #frame({ opcode, final, body }, at) {
    if ([8, 9, 10].includes(opcode)) {
      if (!final || body.length > 125) throw new Error('control-frame');
      return;
    }
    if (opcode === 0 && this.#partial) {
      const partial = this.#partial;
      partial.size += body.length;
      if (partial.size > maxMessageBytes) throw new Error('message-size');
      partial.parts.push(body);
      if (final) {
        this.#partial = undefined;
        this.#message(partial.opcode, Buffer.concat(partial.parts, partial.size), at);
      }
      return;
    }
    if (this.#partial || (opcode !== 1 && opcode !== 2)) throw new Error('frame-order');
    if (final) this.#message(opcode, body, at);
    else this.#partial = { opcode, size: body.length, parts: [body] };
  }

  observe(chunk, encoding, at) {
    if (this.#stopped) return;
    try {
      if (!this.#responseSeen) {
        this.#upgrade(chunk, at);
        return;
      }
      const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined);
      this.#pending = this.#pending.length ? Buffer.concat([this.#pending, incoming]) : incoming;
      for (let frame; (frame = frameAt(this.#pending));) {
        this.#pending = frame.rest;
        this.#frame(frame, at);
      }
    } catch (error) {
      const reasons = ['upgrade-header', 'upgrade-status', 'missing-accept-key', 'frame-size', 'frame-flags',
        'frame-json', 'welcome-shape', 'status-shape', 'control-frame', 'message-size', 'frame-order'];
      this.#fail(reasons.includes(error.message) ? error.message : 'observer-failure', at);
    }
  }

  #fail(reason, at) {
    this.#stopped = true;
    this.#pending = Buffer.alloc(0);
    this.#partial = undefined;
    this.#write('observer-error', at, { reason });
  }

  close(hadError) {
    const at = timestamp();
    if (this.#pending.length || this.#partial) this.#fail('incomplete-frame', at);
    this.#write('close', at, { statusCount: this.#statusSeq, hadError });
  }
}

export function observeViteSocketWrites(proxy, publish) {
  proxy.on('proxyReqWs', (_upstream, request, socket) => {
    if (request.url?.split('?', 1)[0] !== '/ws') return;
    const key = request.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      publish({ source: 'vite', event: 'observer-error', connKey: null, ...timestamp(), reason: 'missing-connect-key' });
      return;
    }
    const observation = new ConnectionWrites(digest(key), publish);
    const originalWrite = socket.write;
    socket.write = function (...args) {
      const at = timestamp();
      const result = Reflect.apply(originalWrite, this, args);
      observation.observe(args[0], args[1], at);
      return result;
    };
    socket.once('close', hadError => observation.close(hadError));
  });
}

function requiredPort(name) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Missing or invalid ' + name);
  return value;
}

async function main() {
  const tracePath = process.env.AHC_065_VITE_TRACE;
  if (!tracePath) throw new Error('Missing AHC_065_VITE_TRACE');
  const webPort = requiredPort('AHC_WEB_PORT');
  const backendPort = requiredPort('AHC_HTTP_PORT');
  const root = process.cwd();
  const vitePath = pathToFileURL(resolve(root, 'node_modules/vite/dist/node/index.js')).href;
  const { createServer, loadConfigFromFile } = await import(vitePath);
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' }, resolve(root, 'vite.config.ts'), root);
  const output = createWriteStream(tracePath, { flags: 'wx' });
  await once(output, 'open');
  let outputFailed = false;
  output.on('error', () => {
    outputFailed = true;
    process.exitCode = 1;
    process.stderr.write('Vite WebSocket timing output failed.\n');
  });
  const vite = await createServer({
    ...config,
    root,
    cacheDir: process.env.AHC_VITE_CACHE,
    configFile: false,
    server: {
      ...config.server,
      host: '127.0.0.1',
      port: webPort,
      strictPort: true,
      watch: null,
      hmr: false,
      proxy: {
        '/api': { target: 'http://127.0.0.1:' + backendPort, changeOrigin: false },
        '/ws': {
          target: 'ws://127.0.0.1:' + backendPort,
          ws: true,
          configure: proxy => observeViteSocketWrites(proxy, event => {
            if (!outputFailed) output.write(JSON.stringify(event) + '\n');
          }),
        },
      },
    },
  });
  await vite.listen();
  vite.printUrls();
  const stop = async () => {
    await vite.close();
    output.end();
    await finished(output);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => stop().catch(() => { process.exitCode = 1; }));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
