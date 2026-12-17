import { createServer } from 'node:http'
import { once } from 'node:events'

/**
 * @param {(request: Request) => Response | Promise<Response>} routes
 * @param {(server: string) => Promise<void>} run
 */
export async function withFakeServer(routes, run) {
  const listener = createServer(async (incoming, outgoing) => {
    const controller = new AbortController()
    outgoing.on('close', () => controller.abort())
    try {
      const method = incoming.method ?? 'GET'
      const headers = new Headers()
      for (const [key, values] of Object.entries(incoming.headersDistinct)) {
        for (const value of values ?? []) headers.append(key, value)
      }
      /** @type {Uint8Array[]} */
      const chunks = []
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk))
      const request = new Request(new URL(incoming.url ?? '/', server), {
        method, headers, signal: controller.signal,
        ...(chunks.length ? { body: new Uint8Array(Buffer.concat(chunks)) } : {})
      })
      const reply = await routes(request)
      outgoing.writeHead(reply.status, Object.fromEntries(reply.headers))
      outgoing.end(Buffer.from(await reply.arrayBuffer()))
    } catch {
      outgoing.destroy()
    }
  })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  if (!address || typeof address === 'string') throw new Error('回环监听失败')
  const server = 'http://127.0.0.1:' + address.port
  try {
    await run(server)
  } finally {
    const closed = once(listener, 'close')
    listener.close()
    listener.closeAllConnections()
    await closed
  }
}
