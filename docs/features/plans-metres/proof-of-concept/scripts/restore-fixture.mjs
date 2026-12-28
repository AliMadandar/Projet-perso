import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { linksProbe } from '../src/links-probe.mjs';
import { env, instrument, readFixture, call } from './lifecycle-fixture.mjs';
import { ab, sampleDraft, sampleLine } from './links-fixture.mjs';

export const addedMigrations = ['009-exp009-private.sql', '010-exp009-revisions.sql', '011-exp014-writer-guard.sql'];
export const privateTables = ['surveys', 'rooms', 'room_revisions', 'survey_documents', 'measure_links', 'meter_requests'];
const login = 'admin-exp014', password = 'fictif-exp014-local', actor = 'Administration fictive';

export const loadClone = (clone, path) => import(pathToFileURL(join(clone.path, path)));

export function addMigrations(clone, { fault = false } = {}) {
  instrument(clone);
  const last = join(clone.path, 'migrations', addedMigrations.at(-1));
  writeFileSync(last, readFixture('experiments/EXP-014-writer-guard.sql'));
  const entry = join(clone.path, 'src', 'store.js');
  const source = readFileSync(entry, 'utf8');
  const opening = '  const db = new DatabaseSync(path);';
  assert.equal(source.split(opening).length, 2);
  writeFileSync(entry, source.replace(opening, opening +
    "\n  db.function('rivqo_meter_writer', { directOnly: true }, () => 1);"));
  if (fault) appendFileSync(last, '\nCREATE TABLE rooms (exp014_duplicate INTEGER);\n');
}

export function bootClone(clone, filename) {
  // Un nouveau processus charge les migrations du clone et ferme ses fichiers à la sortie.
  return execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {openStore} from './src/store.js'; const s = openStore(process.argv[1]); s.close();",
    filename], { cwd: clone.path, env, encoding: 'utf8', stdio: 'pipe', timeout: 15000 });
}

export function makeSigned(w, client, draft, validate = () => w.status(draft.id, 'Validé', draft.version, actor)) {
  const validated = validate();
  const sent = w.status(draft.id, 'Envoyé', validated.version, actor);
  const token = client.create(draft.id, actor).path.split('#')[1];
  const view = client.view(token);
  assert.equal(view.document.version, sent.version);
  client.reply(token, { name: 'Signataire fictif', confirm: true, decision: 'Accepté',
    consent: view.consent, digest: view.digest, ink: [[[8, 8], [14, 14]]] });
  const result = w.findDoc(draft.id);
  assert.equal(result.status, 'Accepté');
  return { token, result };
}

export async function seedHistorical(clone, filename) {
  const store = clone.openStore(filename);
  try {
    assert.equal(store.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    // Le socle commercial conserve sa structure avec des coordonnées fictives.
    store.db.prepare('INSERT INTO settings VALUES(1,?,1)').run(JSON.stringify({ name: 'Atelier fictif EXP-014' }));
    store.db.exec("INSERT INTO users(name,login,hash,role,active) VALUES('Initialisation','init','disabled','Lecture',0)");
    const w = clone.workspace(store.db);
    const { auth } = await loadClone(clone, 'src/auth.js');
    const access = await auth(w);
    await access.add({ name: actor, login, password, role: 'Administrateur' }, actor);
    const id = w.get('SELECT id FROM users WHERE login=?', login).id;
    const { portal } = await loadClone(clone, 'src/portal.js');
    const original = w.save(sampleDraft([sampleLine()]), actor);
    const updated = w.save({ ...original, title: 'Devis historique révisé' }, actor);
    const history = makeSigned(w, portal(w), updated);
    assert.equal(history.result.lines[0].quantity, ab.old_quantity_cent);
    assert.equal(history.result.total, 49005);
    const editable = w.save({ ...sampleDraft([sampleLine()]), title: 'Brouillon historique indépendant' }, actor);
    return { id, signed: history, editable };
  } finally { store.close(); }
}

export function privateFixture(clone, db, historical, checkpoint) {
  const w = clone.workspace(db);
  const p = linksProbe(w, { document: clone.document, uuid: clone.uuid, fixedTier: clone.fixedTier,
    carryRevisionBindings: true, checkpoint });
  const surveyId = randomUUID(), roomId = randomUUID(), calcId = randomUUID();
  w.run('INSERT INTO surveys VALUES(?,?)', surveyId, 'EXP014-PROVENANCE-PRIVEE-FICTIVE');
  const saveSource = (baseVersion, pose) => p.saveSource({
    surveyId, roomId, calcId, baseVersion,
    expression: { op: 'mul', left: { op: 'add', left: { op: 'wall', id: 'a' }, right: { op: 'wall', id: 'b' } },
      right: { op: 'literal', value: pose, unit: 'mm' } },
    data: { roomId, ceilingMm: 2500, walls: [{ id: 'a', mm: 3000 }, { id: 'b', mm: 2500 }] }
  });
  const save = payload => p.save(historical.id, payload);
  async function attach(source) {
    const key = randomUUID();
    const input = {
      draft: sampleDraft([sampleLine()]),
      meter: { requestId: randomUUID(), surveyId, confirmSurvey: true,
        links: [{ action: 'apply', lineKey: key, ordinal: 0, source, confirm: true }] }
    };
    return { key, input, result: await save(input) };
  }
  const keep = ({ result, key }, title) => ({
    draft: { ...result, title },
    meter: { requestId: randomUUID(), surveyId, links: [{ action: 'keep', lineKey: key, ordinal: 0 }] }
  });
  return { w, p, saveSource, save, attach, keep, surveyId };
}

export async function serveRestored(clone, filename) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: clone.path, env: { ...env, PORT: '0', DB_PATH: filename }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let message = '', port;
  child.stdout.on('data', chunk => { message += chunk; port = message.match(/Rivqo · port (\d+)/)?.[1]; });
  child.stderr.on('data', chunk => { message += chunk; });
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'close');
    child.kill();
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await exited; } finally { clearTimeout(watchdog); }
  };
  try {
    for (let i = 0; i < 150 && !port && child.exitCode === null; i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(port, message);
    const origin = 'http://127.0.0.1:' + port;
    const response = await fetch(origin + '/health', { headers: { Connection: 'close' }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    const authenticate = async () => (await call(origin, 'login', { data: { login, password } })).cookie;
    return { origin, authenticate, close };
  } catch (error) {
    await close();
    throw error;
  }
}
