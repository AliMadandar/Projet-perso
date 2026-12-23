import { createServer } from 'node:http';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configure, maxBody, visitId } from './load-fixture.mjs';
import { fail, loadStore, ok } from './load-store.mjs';

const [, , copy, filename, variant] = process.argv;
const importClone = file => import(pathToFileURL(join(copy, 'src', file)).href);
const [{ openStore }, { workspace }, { auth }] = await Promise.all(['store.js', 'workspace.js', 'auth.js'].map(importClone));
const store = openStore(filename);
configure(store.db);
if (variant === 'indexed') {
  store.db.exec('CREATE INDEX load_room_page ON rooms(survey_id,archived,id); PRAGMA wal_checkpoint(TRUNCATE)');
}
const w = workspace(store.db);
const access = await auth(w);
const data = loadStore(w);
let observation;

function inputError(status, code) {
  return Object.assign(new Error(code), { status });
}
async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw inputError(415, 'JSON_REQUIRED');
  const chunks = [];
  let size = 0;
  let oversized = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) oversized = true;
    if (!oversized) chunks.push(chunk);
  }
  if (oversized) throw inputError(413, 'BODY_LIMIT');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw inputError(400, 'INVALID_JSON');
  }
}
async function decide(req, res, url) {
  if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) return fail(403, 'ORIGIN');
  if (req.method === 'POST' && url.pathname === '/login') {
    const token = await access.login(await body(req), req.socket.remoteAddress);
    res.setHeader('Set-Cookie', 'ma_session=' + token + '; Path=/; HttpOnly; SameSite=Strict');
    return ok({ ok: true });
  }
  const actor = access.current(req);
  if (!actor) return fail(401, 'SESSION');
  if (req.method === 'GET' && url.pathname === '/rooms') {
    const start = performance.now();
    const result = data.read(actor.id, url.searchParams.get('visit'), url.searchParams.get('after') ?? '');
    res.setHeader('Server-Timing', 'store;dur=' + (performance.now() - start).toFixed(3));
    return result;
  }
  if (req.method === 'POST' && url.pathname.startsWith('/rooms/')) {
    const input = await body(req);
    if (!access.current(req)) return fail(401, 'SESSION');
    const start = performance.now();
    const result = data.write(actor, url.pathname.slice('/rooms/'.length), input);
    res.setHeader('Server-Timing', 'store;dur=' + (performance.now() - start).toFixed(3));
    return result;
  }
  return fail(404, 'ROUTE');
}
const server = createServer(async (req, res) => {
  let reply;
  try {
    reply = await decide(req, res, new URL(req.url, 'http://localhost'));
  } catch (error) {
    reply = error.status ? fail(error.status, error.message) : fail(500, 'INTERNAL_ERROR');
  }
  const encoded = JSON.stringify(reply.body);
  res.writeHead(reply.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(encoded) });
  res.end(encoded);
});
server.listen(0, '127.0.0.1', () => process.send({ url: 'http://127.0.0.1:' + server.address().port, plan: data.plan(visitId(0)) }));

function memory() {
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  return { rss, heapUsed, heapTotal };
}
function start() {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  const before = memory(), peak = { ...before };
  const timer = setInterval(() => {
    for (const [field, bytes] of Object.entries(memory())) peak[field] = Math.max(peak[field], bytes);
  }, 10);
  observation = { histogram, timer, before, peak, cpu: process.cpuUsage(), loop: performance.eventLoopUtilization() };
}
function stop() {
  const { histogram, timer, before, peak, cpu, loop } = observation;
  clearInterval(timer);
  histogram.disable();
  const after = memory();
  for (const [field, bytes] of Object.entries(after)) peak[field] = Math.max(peak[field], bytes);
  observation = null;
  return { memory: { before, peak, after }, cpuMicroseconds: process.cpuUsage(cpu),
    eventLoopUtilization: performance.eventLoopUtilization(loop),
    eventLoopDelay: { samples: histogram.count, p95Ms: histogram.count ? histogram.percentile(95) / 1e6 : null,
      maxMs: histogram.count ? histogram.max / 1e6 : null } };
}
process.on('message', message => {
  if (message === 'start') {
    start();
    process.send({ ready: true });
  } else if (message === 'stop') {
    process.send(stop());
  } else if (message === 'close') {
    server.close(() => {
      store.close();
      process.disconnect();
    });
  }
});
