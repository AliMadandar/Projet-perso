import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, freemem, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { commercialCommit, makeCommercialClone } from './links-fixture.mjs';
import { buildCorpus, busyTimeoutMs, canary, fixtureHash, load, loginFor, maxBody, password,
  readLimit, roomId, sha256, shuffle, snapshot, stress, versionFor, visitId } from './load-fixture.mjs';

const root = new URL('../../../../../', import.meta.url);
const fileSize = path => statSync(path, { throwIfNoEntry: false })?.size ?? 0;
const sizes = path => ({ databaseBytes: fileSize(path), walBytes: fileSize(path + '-wal') });
const stores = ['unindexed', 'indexed'];

async function startServer(copy, path, variant) {
  const child = fork(new URL('./load-server.mjs', import.meta.url), [copy, path, variant], {
    execArgv: [], env: { PATH: process.env.PATH, TZ: 'UTC', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) }
  });
  const reply = async () => {
    const controller = new AbortController();
    try {
      return (await Promise.race([
        once(child, 'message', { signal: controller.signal }),
        once(child, 'exit', { signal: controller.signal }).then(([code]) => { throw Error('Serveur EXP-013 arrêté · ' + code); })
      ]))[0];
    } finally { controller.abort(); }
  };
  const timeout = setTimeout(() => child.kill(), 15000);
  let ready;
  try { ready = await reply(); } finally { clearTimeout(timeout); }
  return {
    ...ready,
    async observe(message) {
      const result = reply();
      child.send(message);
      return result;
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, 'exit');
      child.send('close');
      const watchdog = setTimeout(() => child.kill(), 5000);
      try { await closed; } finally { clearTimeout(watchdog); }
    }
  };
}

function makeRequest(server, raw, repetition, variant) {
  return async (path, { cookie, payload, phase, index, expectCode, expectedStatus = 200 } = {}) => {
    const bytes = payload === undefined ? undefined : JSON.stringify(payload);
    const start = performance.now();
    let result;
    try {
      const res = await fetch(server.url + path, { method: bytes === undefined ? 'GET' : 'POST',
        headers: { ...(cookie && { Cookie: cookie }), ...(bytes !== undefined && { 'Content-Type': 'application/json' }) },
        body: bytes, signal: AbortSignal.timeout(10000) });
      const response = await res.text();
      const elapsedMs = performance.now() - start;
      const storeMs = res.headers.get('server-timing')?.match(/^store;dur=(.+)$/)?.[1];
      result = { status: res.status, data: JSON.parse(response), cookie: res.headers.get('set-cookie')?.split(';')[0] };
      if (phase) raw.push({ variant, repetition, phase, index, status: res.status, expectedStatus: [expectedStatus].flat().join('|'),
        code: result.data.code ?? '', elapsedMs, storeMs: storeMs ? Number(storeMs) : '',
        requestBytes: bytes === undefined ? 0 : Buffer.byteLength(bytes), responseBytes: Buffer.byteLength(response) });
      assert.equal(res.headers.get('cache-control'), 'no-store');
    } catch (error) {
      if (phase && !result) raw.push({ variant, repetition, phase, index, status: 'transport', expectedStatus: [expectedStatus].flat().join('|'),
        code: 'HTTP_ERROR', elapsedMs: performance.now() - start });
      throw error;
    }
    const accepts = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
    assert.ok(accepts.includes(result.status), [variant, repetition, phase, index, result.status, result.data.code].join('/'));
    if (expectCode) assert.equal(result.data.code, expectCode);
    return result;
  };
}

async function distribute(rows, sessions, work) {
  const all = await Promise.allSettled(sessions.map(async (session, worker) => {
    for (let i = worker; i < rows.length; i += sessions.length) await work(rows[i], i, session);
  }));
  const rejected = all.find(row => row.status === 'rejected');
  if (rejected) throw rejected.reason;
}

function series(values) {
  assert.ok(values.length);
  const sorted = values.toSorted((a, b) => a - b);
  const percentile = percent => sorted[Math.ceil(percent * sorted.length) - 1];
  const mean = values.reduce((total, ms) => total + ms, 0) / values.length;
  const sd = values.length > 1 ?
    Math.sqrt(values.reduce((total, ms) => total + (ms - mean) ** 2, 0) / (values.length - 1)) : null;
  return { n: values.length, min: sorted[0], p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), max: sorted.at(-1), mean, sd };
}

function jobs(config, repetition, variant) {
  const visits = Array.from({ length: config.visits }, (_, i) => i);
  const roomNumbers = Array.from({ length: config.rooms_per_visit }, (_, i) => i);
  const key = load.seed + repetition * 73;
  const visitsInOrder = shuffle(visits, key);
  const pages = Array.from({ length: config.warmups + config.reads }, (_, index) => {
    const visit = visitsInOrder[index % visits.length];
    const start = index % 2 === 0 ? 0 : readLimit;
    return { visit, start, after: start ? roomId(visit, start - 1) : '' };
  });
  const reserved = variant === 'stress' ? [[0, 0]] : [];
  const targets = [...reserved, ...shuffle(
    visits.flatMap(visit => roomNumbers.map(room => [visit, room])).filter(([visit, room]) => visit !== 0 || room > 2), key + 1
  )].slice(0, config.warmups + config.writes);
  assert.equal(targets.length, config.warmups + config.writes);
  const writes = targets.map(([visit, room], index) => command(visit, room, 'sample-' + index, variant === 'stress' && !visit && !room));
  // Conserver l'écriture du gros snapshot dans les échantillons mesurés.
  if (reserved.length) [writes[0], writes[config.warmups]] = [writes[config.warmups], writes[0]];
  return { pages, writes };
}

function command(visit, room, requestId, large = false) {
  const baseVersion = versionFor(room);
  return { path: '/rooms/' + roomId(visit, room), visit, room, large, payload: {
    requestId, visitId: visitId(visit), baseVersion, snapshot: snapshot(visit, room, baseVersion + 1, large)
  } };
}

async function guardChecks(request, writers, reader, item, path, variant) {
  const [writer, otherWriter] = writers;
  const { payload } = item;
  const ack = { requestId: payload.requestId, version: payload.baseVersion + 1 };
  let index = 0;
  const call = (path, options = {}) => request(path, { phase: 'control', index: ++index, ...options });
  assert.deepEqual((await call(item.path, { cookie: writer, payload })).data, ack);
  await call(item.path, { cookie: writer, payload: { ...payload, snapshot: { ...payload.snapshot, name: 'Modification' } },
    expectedStatus: 409, expectCode: 'REQUEST_REUSED' });
  await call(item.path, { cookie: writer, payload: { ...payload, requestId: 'stale' }, expectedStatus: 409, expectCode: 'ROOM_VERSION' });
  await call(item.path, { cookie: writer, payload: { ...payload, visitId: visitId(item.visit === 0 ? 1 : 0) },
    expectedStatus: 404, expectCode: 'ROOM_SCOPE' });
  await call('/rooms?visit=' + visitId(0), { expectedStatus: 401, expectCode: 'SESSION' });
  await call('/rooms?visit=' + visitId(0), { cookie: reader });
  await call('/rooms?visit=' + visitId(1), { cookie: reader, expectedStatus: 403, expectCode: 'VISIT_SCOPE' });
  const controlled = command(0, 1, 'controlled-write');
  await call(controlled.path, { cookie: reader, payload: controlled.payload, expectedStatus: 403, expectCode: 'WRITE_ROLE' });
  await call(controlled.path, { cookie: writer, payload: { ...controlled.payload,
    snapshot: { ...controlled.payload.snapshot, note: 'é'.repeat(maxBody / 2) } }, expectedStatus: 413, expectCode: 'BODY_LIMIT' });
  const race = ['race-a', 'race-b'].map(requestId => command(0, 2, requestId));
  race[1].payload.snapshot.name = 'Seconde modification fictive';
  const results = await Promise.all(race.map((item, i) => call(item.path,
    { cookie: i ? otherWriter : writer, payload: item.payload, expectedStatus: [200, 409] })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(results.find(result => result.status === 409).data.code, 'ROOM_VERSION');
  const extraWrites = [race[results.findIndex(result => result.status === 200)]];
  if (variant !== 'stress') return { checks: index, extraWrites };

  const locker = new DatabaseSync(path);
  try {
    locker.exec('BEGIN IMMEDIATE');
    await call(controlled.path, { cookie: writer, payload: controlled.payload, expectedStatus: 503, expectCode: 'STORE_BUSY' });
    assert.equal(locker.prepare('SELECT version FROM rooms WHERE id=?').get(controlled.payload.snapshot.roomId).version,
      controlled.payload.baseVersion);
    assert.equal(locker.prepare('SELECT count(*) AS n FROM load_receipts WHERE request_id=?').get(controlled.payload.requestId).n, 0);
    locker.exec('ROLLBACK');
  } finally { locker.close(); }
  await sleep(busyTimeoutMs);
  const written = (await call(controlled.path, { cookie: writer, payload: controlled.payload })).data;
  assert.equal(written.version, controlled.payload.baseVersion + 1);
  assert.deepEqual((await call(controlled.path, { cookie: writer, payload: controlled.payload })).data, written);
  return { checks: index, extraWrites: [...extraWrites, controlled], busyRecovered: true };
}

function verify(filename, initial, writes) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    const count = table => db.prepare('SELECT count(*) AS n FROM ' + table).get().n;
    assert.equal(count('surveys'), initial.visits);
    assert.equal(count('rooms'), initial.rooms);
    assert.equal(count('room_revisions'), initial.revisions + writes.length);
    for (const table of ['load_events', 'load_receipts']) assert.equal(count(table), writes.length);
    const current = db.prepare(`SELECT r.version, rr.snapshot, e.version AS event_version, m.version AS receipt_version
      FROM rooms r JOIN room_revisions rr ON rr.room_id=r.id AND rr.room_version=r.version
      JOIN load_events e ON e.room_id=r.id AND e.version=r.version
      JOIN load_receipts m ON m.actor_id=e.actor_id AND m.request_id=e.request_id
      WHERE r.id=? AND r.survey_id=? AND e.request_id=? AND m.room_id=r.id`);
    const previous = db.prepare('SELECT snapshot FROM room_revisions WHERE room_id=? AND room_version=? AND survey_id=?');
    for (const { payload, visit, room, large } of writes) {
      const id = payload.snapshot.roomId, version = payload.baseVersion + 1;
      const saved = current.get(id, payload.visitId, payload.requestId);
      assert.ok(saved);
      assert.equal(saved.version, version);
      assert.equal(saved.receipt_version, version);
      assert.equal(saved.event_version, version);
      assert.equal(saved.snapshot, JSON.stringify(payload.snapshot));
      assert.equal(previous.get(id, payload.baseVersion, payload.visitId).snapshot,
        JSON.stringify(snapshot(visit, room, payload.baseVersion, large)));
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);
    return { integrity: 'ok', foreignKeyErrors: 0, acknowledgedWritesVerified: writes.length };
  } finally { db.close(); }
}

async function runSeries(copy, path, config, initial, repetition, variant, raw, disk) {
  const server = await startServer(copy, path, variant === 'stress' ? 'indexed' : variant);
  const request = makeRequest(server, raw, repetition, variant);
  const { pages, writes } = jobs(config, repetition, variant);
  const mark = stage => disk.push({ variant, repetition, stage, ...sizes(path) });
  mark('initial');
  try {
    const sessions = [];
    for (let i = 0; i <= config.writers; i++) {
      const login = await request('/login', { payload: { login: loginFor(i), password } });
      assert.ok(login.cookie);
      sessions.push(login.cookie);
    }
    assert.equal(new Set(sessions).size, config.writers + 1);
    const reader = sessions.pop();
    const read = phase => async ({ visit, start, after }, index, cookie) => {
      const result = await request('/rooms?visit=' + visitId(visit) + '&after=' + after, { phase, index, cookie });
      const expected = Array.from({ length: Math.min(readLimit, config.rooms_per_visit - start) }, (_, i) => {
        const room = start + i, version = versionFor(room);
        return { id: roomId(visit, room), version,
          snapshot: snapshot(visit, room, version, variant === 'stress' && visit === 0 && room === 0) };
      });
      assert.deepEqual(result.data.rooms, expected);
      assert.equal(result.data.next, expected.at(-1)?.id ?? null);
    };
    const write = phase => async ({ path, payload }, index, cookie) => {
      const result = await request(path, { phase, index, cookie, payload });
      assert.deepEqual(result.data, { requestId: payload.requestId, version: payload.baseVersion + 1 });
    };
    async function measure(phase, data, operation) {
      await distribute(data.slice(0, config.warmups), sessions, operation(phase + '-warmup'));
      await server.observe('start');
      const start = performance.now();
      await distribute(data.slice(config.warmups), sessions, operation(phase));
      const elapsedMs = performance.now() - start;
      const resource = await server.observe('stop');
      mark(phase);
      const measured = raw.filter(row => row.repetition === repetition && row.variant === variant && row.phase === phase);
      const httpMs = series(measured.map(row => row.elapsedMs));
      return { httpMs, storeMs: series(measured.map(row => row.storeMs)), requestsPerSecond: measured.length * 1000 / elapsedMs,
        unexpectedErrors: measured.filter(row => row.status !== 200).length,
        requestBytes: measured.reduce((total, row) => total + row.requestBytes, 0),
        responseBytes: measured.reduce((total, row) => total + row.responseBytes, 0),
        largestRequestBytes: Math.max(...measured.map(row => row.requestBytes)),
        largestResponseBytes: Math.max(...measured.map(row => row.responseBytes)), ...resource };
    }
    const reads = await measure('read', pages, read);
    const saves = await measure('write', writes, write);
    const controls = await guardChecks(request, sessions, reader, writes[0], path, variant);
    mark('post-controls');
    const checks = verify(path, initial, [...writes, ...controls.extraWrites]);
    return { variant, repetition, sessions: config.writers, reads, writes: saves, plan: server.plan, ...checks,
      controlResponses: controls.checks, ...(controls.busyRecovered && { busyRecovered: true }) };
  } finally { await server.close(); }
}

export async function runLoadExperiment(output, config = load, stressConfig = stress) {
  const raw = [], disk = [];
  const write = (file, value) => writeFileSync(join(output, file), value);
  const json = (file, value) => write(file, JSON.stringify(value, null, 2) + '\n');
  const cell = value => {
    const string = String(value ?? '');
    return /[",\r\n]/.test(string) ? '"' + string.replaceAll('"', '""') + '"' : string;
  };
  const csv = (columns, rows) => columns.join(',') + '\n' +
    rows.map(row => columns.map(key => cell(row[key])).join(',')).join('\n') + '\n';
  const latencyCsv = () => csv(['variant', 'repetition', 'phase', 'index', 'status', 'expectedStatus', 'code',
    'elapsedMs', 'storeMs', 'requestBytes', 'responseBytes'], raw);
  const copy = await makeCommercialClone(output);
  const directory = mkdtempSync(join(output, 'load-fixture-'));
  async function corpus(variant, settings, large) {
    const pristine = join(directory, variant + '-seed.sqlite');
    return [pristine, await buildCorpus(copy, pristine, settings, { large })];
  }
  async function seriesFor(pristine, initial, settings, repetition, variant) {
    const path = join(directory, variant + '-' + repetition + '.sqlite');
    copyFileSync(pristine, path);
    try { return await runSeries(copy.path, path, settings, initial, repetition, variant, raw, disk); }
    finally {
      for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
    }
  }
  try {
    const diskInfo = statfsSync(output);
    json('system-env.json', { revisionBeforeBenchmark: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      commercialCommit, fixtureHash, seed: load.seed, source: 'SYNTHETIC', node: process.version, sqlite: process.versions.sqlite,
      benchmarkSources: Object.fromEntries(['load-fixture.mjs', 'load-experiment.mjs', 'load-store.mjs', 'load-server.mjs']
        .map(file => [file, sha256(readFileSync(new URL(file, import.meta.url)))])),
      platform: process.platform, arch: process.arch, release: release(), cpu: cpus()[0]?.model, parallelism: availableParallelism(),
      ramBytes: totalmem(), freeRamBytes: freemem(), filesystemType: diskInfo.type,
      filesystemFreeBytes: diskInfo.bavail * diskInfo.bsize, network: 'loopback HTTP', separateServerProcess: true,
      journalMode: 'WAL', synchronous: 'FULL', autoCheckpoint: false, busyTimeoutMs, maxBodyBytes: maxBody });
    const [pristine, initial] = await corpus('load', config);
    const standard = [];
    for (let repetition = 1; repetition <= config.repetitions; repetition++) {
      // Alterner l'ordre des variantes tout en conservant la même permutation du corpus.
      for (const variant of repetition % 2 ? stores : stores.toReversed()) {
        standard.push(await seriesFor(pristine, initial, config, repetition, variant));
      }
    }
    let exploratory = null;
    if (stressConfig) {
      const [stressFile, stressInitial] = await corpus('stress', stressConfig, true);
      exploratory = { corpus: stressInitial, series: await seriesFor(stressFile, stressInitial, stressConfig, 1, 'stress') };
    }
    const summary = { experiment: 'EXP-013', source: 'SYNTHETIC', seed: load.seed, fixtureHash, thresholdMs: 500,
      corpus: initial, standard, exploratory, rawLatencySha256: sha256(latencyCsv()),
      thresholdMet: standard.every(row => [row.reads, row.writes].every(phase => phase.httpMs.p95 <= 500 && phase.unexpectedErrors === 0)) };
    json('stats.json', summary);
    write('query-plans.txt', [standard.find(row => row.variant === 'unindexed'), standard.find(row => row.variant === 'indexed')]
      .map(row => row.variant + '\n' + row.plan.join('\n')).join('\n\n') + '\n');
    return summary;
  } finally {
    write('raw-latency.csv', latencyCsv());
    write('sizes.csv', csv(['variant', 'repetition', 'stage', 'databaseBytes', 'walBytes'], disk));
    assert.ok(!readFileSync(join(output, 'raw-latency.csv'), 'utf8').includes(canary));
    copy.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
