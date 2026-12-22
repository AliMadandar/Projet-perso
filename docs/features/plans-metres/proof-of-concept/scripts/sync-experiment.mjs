import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { offlineApi } from '../src/offline-api.mjs';
import { openSyncStore, syncInstallation as installation, syncVisit as visitId } from '../src/sync-store.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const contract = (requestId, roomId, baseVersion, changes) => ({
  requestId, roomId, baseVersion, installation, visitId, changes
});

async function serve(filename, options) {
  const store = openSyncStore(filename);
  const api = offlineApi({ store, ...options });
  const server = createServer((req, res) => void api(req, res, req.url)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/offline/api/';

  async function authenticate(owner) {
    const response = await fetch(url + 'login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: owner, pin: 'test-' + owner }) });
    assert.equal(response.status, 200);
    return {
      cookie: response.headers.get('set-cookie').split(';')[0],
      'X-Visit-Session': (await response.json()).proof
    };
  }

  return { store, url, authenticate, async close() {
    await new Promise(resolve => server.close(resolve));
    store.close();
  } };
}

function integrity(store, room) {
  const db = store.db;
  const counts = {};
  for (const table of ['history', 'events', 'receipts']) {
    counts[table] = db.prepare('SELECT count(*) AS n FROM ' + table + ' WHERE room=?').get(room).n;
  }
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(counts.history, counts.events);
  assert.equal(counts.receipts, counts.events);
  return { ...counts, version: store.getRoom(room).version };
}

export async function runSyncExperiment(output) {
  const manifest = JSON.parse(read('evidence/EXP-001/hashes.json'));
  for (const id of ['DS-06', 'DS-07']) {
    assert.equal(sha256(read('datasets/' + id + '.json')), manifest['datasets/' + id + '.json']);
  }
  const fixture = JSON.parse(read('datasets/DS-07.json'));
  const retry = fixture.cases.find(row => row.id === 'Q-retry');
  const directory = mkdtempSync(join(output ?? tmpdir(), 'rivqo-sync-'));
  const records = [];
  let server;
  try {
    let lost = 0, unavailable = 0;
    const drop = new Set(), delayed = new Set();
    function fault(stage, id) {
      if (stage === 'after' && drop.delete(id)) { lost++; return 'drop'; }
      if (stage === 'before' && delayed.delete(id)) { unavailable++; return 'unavailable'; }
    }
    const filename = join(directory, 'restart.sqlite');
    server = await serve(filename, { fault });
    // Journal de preuve minimal, privé des valeurs, du hash et des preuves de session.
    async function observed(name, index, headers, body) {
      const start = performance.now();
      let response;
      try {
        response = await fetch(server.url + 'rooms', {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
      } catch {
        records.push({ name, index, status: 'lost', elapsedMs: performance.now() - start });
        return { status: 'lost' };
      }
      const payload = await response.json();
      records.push({ name, index, status: response.status, ...(payload.version && { version: payload.version }),
        elapsedMs: performance.now() - start });
      return { status: response.status, payload };
    }
    let actor = await server.authenticate(retry.actor);
    const first = contract(retry.request_id, retry.room, retry.version, { mm: 3000 });
    drop.add(first.requestId);
    assert.equal((await observed('response-lost', 0, actor, first)).status, 'lost');
    assert.equal(server.store.getRoom(retry.room).version, 4);
    let initialReceipt;
    for (let i = 1; i <= retry.retries; i++) {
      const attempt = await observed('same-command', i, actor, first);
      assert.equal(attempt.status, 200);
      initialReceipt ??= attempt.payload;
      assert.deepEqual(attempt.payload, initialReceipt);
    }
    const collision = await observed('changed-command', 1, actor, { ...first, changes: { mm: 3100 } });
    assert.deepEqual(collision, { status: 409, payload: { code: 'REQUEST_REUSED' } });
    const other = await server.authenticate('B');
    assert.equal((await observed('other-account', 1, other, first)).status, 403);
    assert.equal((await observed('anonymous', 1, {}, first)).status, 401);

    const resetBefore = integrity(server.store, retry.room);
    assert.deepEqual(resetBefore, { history: 1, events: 1, receipts: 1, version: 4 });
    await server.close();
    server = null;
    server = await serve(filename, { fault });
    actor = await server.authenticate('A');
    const restarted = await observed('restart', 1, actor, first);
    assert.deepEqual(restarted.payload, initialReceipt);
    assert.deepEqual(integrity(server.store, retry.room), resetBefore);

    const invalid = await observed('invalid', 1, actor, contract('invalid-fixture', 'P2', 3, { mm: 0 }));
    assert.equal(invalid.status, 422);
    for (let i = 0; i < 100; i++) {
      const command = contract('unique-' + i, 'P2', 3 + i, { mm: 3500 + i });
      const expected = i % 2 === 0 ? 'lost' : 503;
      (i % 2 === 0 ? drop : delayed).add(command.requestId);
      assert.equal((await observed('unique-injected', i, actor, command)).status, expected);
      const receipt = await observed('unique-recovery', i, actor, command);
      assert.equal(receipt.status, 200);
      assert.equal(receipt.payload.version, 4 + i);
      assert.equal(server.store.getRoom('P2').mm, 3500 + i);
    }
    const load = integrity(server.store, 'P2');
    assert.deepEqual(load, { history: 100, receipts: 100, events: 100, version: 103 });
    const counts = server.store.db.prepare('SELECT count(DISTINCT version) AS versions FROM events WHERE room=?').get('P2');
    assert.equal(counts.versions, 100);
    await server.close();
    server = null;

    server = await serve(join(directory, 'race.sqlite'), { shareFixture: true });
    const [a, b] = await Promise.all(['A', 'B'].map(owner => server.authenticate(owner)));
    const candidates = [
      observed('race', 1, a, contract('race-a', 'P1', 3, { mm: 3100 })),
      observed('race', 2, b, contract('race-b', 'P1', 3, { mm: 3200 }))
    ];
    const raced = await Promise.all(candidates);
    assert.deepEqual(raced.map(row => row.status).sort(), [200, 409]);
    assert.deepEqual(raced.find(row => row.status === 409).payload, { code: 'ROOM_VERSION', currentVersion: 4 });
    const winner = raced[0].status === 200 ? 3100 : 3200;
    assert.equal(server.store.getRoom('P1').mm, winner);
    assert.deepEqual(integrity(server.store, 'P1'), resetBefore);
    const summary = { experiment: 'EXP-007', node: process.version, os: process.platform, sqlite: process.versions.sqlite,
      sameCommandRetries: 100, distinctCommands: 100, responsesLostAfterCommit: lost, unavailableBeforeCommit: unavailable,
      repeatedVersion: resetBefore, distinctVersions: load, duplicateWrites: 0, acknowledgedWritesLost: 0,
      restartReceiptIdentical: true, conflictAtVersion: 4, integrity: 'ok',
      records: records.length };
    if (output) {
      writeFileSync(join(output, 'requests-redacted.jsonl'), records.map(row => JSON.stringify(row)).join('\n') + '\n');
      writeFileSync(join(output, 'server-summary.json'), JSON.stringify(summary, null, 2) + '\n');
    }
    return summary;
  } finally {
    await server?.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
