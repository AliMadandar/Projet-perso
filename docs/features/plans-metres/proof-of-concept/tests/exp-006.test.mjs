import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { offlineApi } from '../src/offline-api.mjs';
import { inspectStorage } from '../src/local-session.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
test('le scénario DS-06 correspond au fichier reçu', () => {
  const bytes = read('datasets/DS-06.json');
  const hashes = JSON.parse(read('evidence/EXP-001/hashes.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes['datasets/DS-06.json']);
  assert.deepEqual(JSON.parse(bytes).cases[0].prepared, ['P1', 'P2']);
});

test('la persistance refusée ne fait pas passer le navigateur pour durable', async () => {
  const refused = await inspectStorage({ persisted: async () => false, persist: async () => false,
    estimate: async () => ({ usage: 2048, quota: 15000 }) });
  assert.deepEqual(refused, { persisted: false, usage: 2048, quota: 15000 });
  const errors = await inspectStorage({ persisted: async () => { throw new Error('denied'); } });
  assert.deepEqual(errors, { persisted: false, usage: null, quota: null });
});

test('les routes fictives contrôlent le compte, la preuve en mémoire et la révocation', async () => {
  const api = offlineApi();
  const server = createServer((req, res) => void api(req, res, req.url)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/offline/api/';
    async function signIn(owner, cookie) {
      const login = await fetch(url + 'login', { method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) },
        body: JSON.stringify({ account: owner, pin: 'test-' + owner }) });
      assert.equal(login.status, 200);
      assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
      return { cookie: login.headers.get('set-cookie').split(';')[0], proof: (await login.json()).proof };
    }

    assert.equal((await fetch(url + 'prepared')).status, 401);
    const a = await signIn('A');
    assert.equal((await fetch(url + 'prepared', { headers: { cookie: a.cookie } })).status, 401);
    const request = (path, session, method = 'GET') => fetch(url + path, { method,
      headers: { cookie: session.cookie, 'X-Visit-Session': session.proof } });
    const successful = await request('prepared', a);
    assert.equal(successful.headers.get('cache-control'), 'no-store');
    const prepared = await successful.json();
    assert.deepEqual(prepared.rooms.map(room => room.id), ['P1', 'P2']);
    assert.deepEqual(prepared.unprepared, ['P3']);
    const b = await signIn('B', a.cookie);
    assert.equal((await request('prepared', a)).status, 401);
    assert.equal((await request('prepared', { ...b, proof: a.proof })).status, 401);
    for (const [path, method] of [['prepared', 'GET'], ['p3', 'GET'], ['journal', 'POST']]) {
      const denied = await request(path, b, method);
      assert.equal(denied.status, 403);
      assert.deepEqual(await denied.json(), { code: 'visit' });
    }
    assert.equal((await request('logout', b, 'POST')).status, 200);
    assert.equal((await request('session', b)).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
