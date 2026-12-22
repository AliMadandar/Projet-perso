// Serveur local du PoC. Les fichiers de l’application et ses données sont hors périmètre.
import http from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { offlineApi } from '../src/offline-api.mjs';
import { openSyncStore } from '../src/sync-store.mjs';
import { fileURLToPath } from 'node:url';

const port = process.argv[2] === '--port' ? Number(process.argv[3]) : 3401;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Port invalide');
const files = new Map([
  ['/sketch/', ['sketch/index.html', 'text/html']],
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
let store;
if (!process.argv.includes('--local-only')) {
  const stateDir = new URL('../.poc-data/', import.meta.url);
  await mkdir(stateDir, { recursive: true });
  store = openSyncStore(fileURLToPath(new URL('sync.sqlite', stateDir)));
}
const handleOfflineApi = offlineApi({ store });
http.createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  try {
    if (await handleOfflineApi(req, res, path)) return;
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ code: 'fixture-error' }));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  if (path === '/offline') return res.writeHead(302, { Location: '/offline/' }).end();
  if (path === '/' || path === '/sketch') return res.writeHead(302, { Location: '/sketch/' }).end();
  const entry = files.get(path);
  if (!entry) return res.writeHead(404).end();
  try {
    const [file, type] = entry;
    const bytes = await readFile(new URL('../' + file, import.meta.url));
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('Croquis Rivqo · http://127.0.0.1:' + port + '/sketch/'));
