// Serveur local du PoC. Les fichiers de l’application et ses données sont hors périmètre.
import http from 'node:http';
import https from 'node:https';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { offlineApi } from '../src/offline-api.mjs';
import { openSyncStore } from '../src/sync-store.mjs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const port = Number(option('--port') ?? 3401), host = option('--host') ?? '127.0.0.1';
const cert = option('--cert'), key = option('--key'), secure = Boolean(cert && key);
const vertical = args.includes('--vertical');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('Port invalide');
if (Boolean(cert) !== Boolean(key) || (host !== '127.0.0.1' && (!vertical || !secure)))
  throw Error('Le partage du PoC demande --vertical, un certificat HTTPS et sa clé.');
const tls = secure ? { cert: await readFile(cert), key: await readFile(key) } : null;
const files = new Map([
  ['/sketch/', ['sketch/index.html', 'text/html']],
  ['/sketch/atelier.css', ['sketch/atelier.css', 'text/css']],
  ['/sketch/sketch.css', ['sketch/sketch.css', 'text/css']],
  ['/sketch/sketch.mjs', ['sketch/sketch.mjs', 'text/javascript']],
  ['/sketch/capture.mjs', ['sketch/capture.mjs', 'text/javascript']],
  ['/src/acquisition-contract.mjs', ['src/acquisition-contract.mjs', 'text/javascript']],
  ['/src/geometry.mjs', ['src/geometry.mjs', 'text/javascript']],
  ['/src/units.mjs', ['src/units.mjs', 'text/javascript']],
  ['/datasets/DS-02.json', ['datasets/DS-02.json', 'application/json']],
  ['/src/sketch.mjs', ['src/sketch.mjs', 'text/javascript']],
  ['/datasets/DS-04.json', ['datasets/DS-04.json', 'application/json']],
  ['/offline/', ['offline/index.html', 'text/html']],
  ['/offline/offline.mjs', ['offline/offline.mjs', 'text/javascript']],
  ['/offline/offline.css', ['offline/offline.css', 'text/css']],
  ['/offline/sw.js', ['src/poc-sw.js', 'text/javascript']],
  ['/src/local-session.mjs', ['src/local-session.mjs', 'text/javascript']],
  ['/src/replay.mjs', ['src/replay.mjs', 'text/javascript']],
  ['/src/sync-contract.mjs', ['src/sync-contract.mjs', 'text/javascript']]
]);
let store, demo, temporary;
if (vertical) {
  const { makeVerticalLab } = await import('./vertical-lab.mjs');
  temporary = mkdtempSync(join(tmpdir(), 'rivqo-exp015-'));
  try { demo = await makeVerticalLab(temporary, secure); }
  catch (error) { rmSync(temporary, { recursive: true, force: true }); throw error; }
  for (const [url, file, type] of [
    ['/essai/', 'vertical/index.html', 'text/html'],
    ['/essai/essai.mjs', 'vertical/essai.mjs', 'text/javascript'],
    ['/essai/essai.css', 'vertical/essai.css', 'text/css'],
    ['/essai/sw.js', 'src/vertical-sw.js', 'text/javascript'],
    ...['vertical-model', 'quantities', 'fractions'].map(name => ['/src/' + name + '.mjs', 'src/' + name + '.mjs', 'text/javascript']),
    ['/datasets/DS-05.json', 'datasets/DS-05.json', 'application/json']
  ]) files.set(url, [file, type]);
} else if (!args.includes('--local-only')) {
  const stateDir = new URL('../.poc-data/', import.meta.url);
  await mkdir(stateDir, { recursive: true });
  store = openSyncStore(fileURLToPath(new URL('sync.sqlite', stateDir)));
}
const handleOfflineApi = demo?.api ?? offlineApi({ store, secure });
const listener = async (req, res) => {
  const path = req.url.split('?')[0];
  try {
    if (await handleOfflineApi(req, res, path)) return;
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ code: 'fixture-error' }));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  if (demo && path === '/essai/temoin') {
    const view = demo.publicView();
    res.writeHead(view ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(view ?? { code: 'not-ready' }));
  }
  if (demo && (path === '/' || path === '/essai')) return res.writeHead(302, { Location: '/essai/' }).end();
  if (path === '/offline') return res.writeHead(302, { Location: '/offline/' }).end();
  if (path === '/' || path === '/sketch') return res.writeHead(302, { Location: '/sketch/' }).end();
  const entry = files.get(path);
  if (!entry) return res.writeHead(404).end();
  try {
    const [file, type] = entry;
    const bytes = await readFile(new URL('../' + file, import.meta.url));
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', ...(path === '/essai/sw.js' && { 'Service-Worker-Allowed': '/' }) });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(500).end();
  }
};
const server = tls ? https.createServer(tls, listener) : http.createServer(listener);
function cleanup() {
  demo?.close();
  store?.close();
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}
server.once('error', error => {
  cleanup();
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('Croquis Rivqo · ' + (secure ? 'https://' : 'http://') +
  host + ':' + server.address().port + (demo ? '/essai/' : '/sketch/')));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(cleanup));
