// Observe the real CLI's fetch without changing its transport, payload, timeout or cursor.
import { channel } from 'node:diagnostics_channel';

const starts = new WeakMap();
channel('undici:request:bodySent').subscribe(({ request }) => {
  if (request.path.split('?')[0] === '/api/v1/agent/wait') starts.set(request, Date.now());
});
channel('undici:request:trailers').subscribe(({ request }) => {
  const start = starts.get(request);
  if (start !== undefined) process.send?.({ start, end: Date.now() });
});
