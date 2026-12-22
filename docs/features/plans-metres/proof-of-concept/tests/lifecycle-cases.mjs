import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, env, fixedTime, makeLifecycleFixture, password, readFixture } from '../scripts/lifecycle-fixture.mjs';
import { sampleDraft, sampleLine } from '../scripts/links-fixture.mjs';

export const sha = value => createHash('sha256').update(value).digest('hex');
const bytes = readFixture('datasets/DS-09.json');
export const fixtureHash = sha(bytes);
assert.equal(fixtureHash, JSON.parse(readFixture('evidence/EXP-001/hashes.json'))['datasets/DS-09.json']);
const marker = JSON.parse(bytes).cases.find(row => row.id === 'C-private').sentinels;

function request(origin, cookie) {
  return async (path, data, status) => (await call(origin, path, { cookie, data, status })).value;
}
const file = (t, name) => readFileSync(join(t.output, name), 'utf8');
const rec = t => file(t, 'calls.jsonl').trim().split('\n').map(line => JSON.parse(line));
const readPdf = path => execFileSync('pdftotext', ['-layout', path, '-'], { env, encoding: 'utf8' });
const statusInput = (d, status) => ({ id: d.id, version: d.version, status });
const draft = (id = randomUUID(), quantity) => ({
  ...sampleDraft([sampleLine(quantity)], id), client: { name: 'Client fictif', email: 'client@example.invalid' },
  notes: 'Note commerciale <img src="/exp009-injection" onerror="window.__exp009=true">'
});
const mail = d => ({ id: d.id, kind: 'devis', message: 'Envoi de test fictif.', confirm: true });

export async function replayLifecycle(parent, browser = false) {
  const fixtures = [];
  try {
    for (const instrumented of [true, false]) fixtures.push(await makeLifecycleFixture(parent, { instrumented, browser }));
    return await scenarios(fixtures, browser);
  } finally {
    await Promise.all(fixtures.map(t => t.close()));
  }
}

async function scenarios([linked, witness], browser) {
  const [url, witnessUrl] = await Promise.all([linked.origin(), witness.origin()]);
  const login = async (target, user) => (await call(target, 'login', { data: { login: user, password } })).cookie;
  const [adminCookie, witnessCookie] = await Promise.all([login(url, linked.logins.Administrateur), login(witnessUrl, witness.logins.Administrateur)]);
  const admin = request(url, adminCookie), control = request(witnessUrl, witnessCookie);
  const publicLinked = request(url), publicControl = request(witnessUrl);
  const roles = [], versions = [], scans = [], proofHashes = {};
  const { w } = linked;
  const roomId = randomUUID(), calcId = randomUUID(), surveyId = randomUUID(), key = randomUUID();
  const secrets = [...marker, roomId, calcId, surveyId, key];
  function scan(channel, value) {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    const matches = secrets.filter(needle => raw.includes(needle)).length;
    scans.push({ channel, matches, bytes: Buffer.byteLength(raw), sha256: sha(raw) });
    assert.equal(matches, 0, 'Canari privé détecté dans ' + channel);
  }
  w.run('INSERT INTO surveys VALUES(?,?)', surveyId, marker[0]);
  const source = (baseVersion, pose) => linked.p.saveSource({
    surveyId, roomId, calcId, baseVersion,
    expression: { op: 'mul', left: { op: 'wall', id: marker[2] }, right: { op: 'literal', value: pose, unit: 'mm' } },
    data: { roomId, ceilingMm: 2500, walls: [{ id: marker[2], mm: 5500 }], testLine: marker[1] }
  });
  const a = await source(0, 1800);
  const fixtureSnapshot = w.get('SELECT snapshot FROM room_revisions WHERE room_id=?', roomId).snapshot;
  assert.ok(w.get('SELECT title FROM surveys WHERE id=?', surveyId).title.includes(marker[0]));
  assert.ok(fixtureSnapshot.includes(marker[1]));
  assert.ok(JSON.parse(fixtureSnapshot).expression.left.id === marker[2]);
  const apply = (origin, lineKey = key) => ({ action: 'apply', lineKey, source: origin, ordinal: 0, confirm: true });
  const meter = (links, fields = {}) => ({ requestId: randomUUID(), surveyId, links, ...fields });
  const create = (d, origin, lineKey) => ({ ...d, meter: meter([apply(origin, lineKey)], { confirmSurvey: true }) });
  const own = d => 'document-measures/' + d.id + '/' + d.version;
  const target = draft();
  let state = await admin('documents', create({ ...target, lines: [sampleLine(1)] }, a));
  let baseline = await control('documents', target);
  const compare = (stage, actual, expected, count = 1) => {
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), stage);
    const actualRevision = w.get('SELECT * FROM revisions WHERE document_id=? AND version=?', actual.id, actual.version);
    assert.deepEqual(actualRevision, witness.w.get('SELECT * FROM revisions WHERE document_id=? AND version=?', actual.id, actual.version));
    assert.equal(actualRevision.at, fixedTime);
    const rows = w.all('SELECT line_key,survey_id,room_version,quantity FROM measure_links WHERE document_id=? AND version=?', actual.id, actual.version);
    assert.equal(rows.length, count);
    if (count) assert.deepEqual({ ...rows[0] }, { line_key: key, survey_id: surveyId, room_version: 1, quantity: 990 });
    assert.equal(w.get('SELECT COUNT(*) AS n FROM survey_documents WHERE document_id=? AND version=?', actual.id, actual.version).n, count);
    versions.push({ stage, status: actual.status, version: actual.version, links: rows.length, timestamp: actualRevision.at,
      total: actual.total, commercialSha256: sha(actualRevision.snapshot) });
    scan('revision-' + stage, actualRevision.snapshot);
  };
  compare('brouillon-initial', state, baseline);
  state = await admin('documents', { ...state, surveyId: marker[0], formula: marker[2],
    meter: meter([{ action: 'keep', lineKey: key, ordinal: 0 }]) });
  baseline = await control('documents', baseline);
  compare('brouillon-enregistre', state, baseline);
  const legacy = await admin('document/' + linked.legacy.id);
  assert.deepEqual(legacy, await control('document/' + witness.legacy.id));
  assert.deepEqual(await admin(own(legacy)), { surveyId: null, links: [] });
  assert.equal(legacy.updated, linked.legacy.created);
  scan('legacy', legacy);
  versions.push({ stage: 'import-historique', status: legacy.status, version: legacy.version, links: 0, timestamp: legacy.updated });

  const otherKey = randomUUID();
  const b = await admin('documents', create(draft(), a, otherKey));
  [state, baseline] = await Promise.all([admin('status', statusInput(state, 'Validé')), control('status', statusInput(baseline, 'Validé'))]);
  compare('valide', state, baseline);
  const proofBeforeCorrection = await admin('revision/' + state.id + '/' + state.version);
  const tokens = await Promise.all([admin('share', { id: state.id }), control('share', { id: baseline.id })]);
  const [token, witnessToken] = tokens.map(item => item.path.split('#')[1]);
  const c = await source(1, 2000);
  assert.equal((await admin('status', statusInput(b, 'Validé'), 409)).error, 'SOURCE_CHANGED');
  assert.equal((await admin('document/' + b.id)).version, b.version);
  assert.equal((await admin(own(b))).links[0].status, 'changed');
  assert.deepEqual(await admin('revision/' + state.id + '/' + state.version), proofBeforeCorrection);
  assert.equal((await admin(own(state))).links[0].quantity, 990);
  assert.equal((await admin(own(state))).links[0].status, 'changed');

  const updated = await admin('documents', { ...b, meter: meter([apply(c, otherKey)]) });
  assert.equal(updated.lines[0].quantity, 1100);
  assert.equal(updated.lines[0].price, b.lines[0].price);
  assert.equal((await admin('status', statusInput(updated, 'Validé'))).status, 'Validé');

  const detachKey = randomUUID();
  const d = await admin('documents', create(draft(), c, detachKey));
  const next = await source(2, 2100);
  assert.equal((await admin('status', statusInput(d, 'Validé'), 409)).error, 'SOURCE_CHANGED');
  const detach = { action: 'detach', lineKey: detachKey, ordinal: 0 };
  assert.equal((await admin('documents', { ...d, meter: meter([detach]) }, 409)).error, 'DETACH_CONFIRM');
  const manual = await admin('documents', { ...d, meter: meter([{ ...detach, confirm: true }]) });
  assert.deepEqual(manual.lines, d.lines);
  assert.deepEqual(await admin(own(manual)), { surveyId, links: [] });
  assert.equal((await admin('status', statusInput(manual, 'Validé'))).status, 'Validé');

  assert.equal((await admin('documents', { ...state, meter: meter([{ action: 'keep', lineKey: key, ordinal: 0 }]) }, 409)).error, 'DOCUMENT_FROZEN');
  const checkPublic = async label => {
    const current = await publicLinked('portal', { token });
    assert.deepEqual(current, await publicControl('portal', { token: witnessToken }));
    assert.equal(current.digest, sha(JSON.stringify(current.document)));
    scan('portail-' + label, current);
    return current;
  };
  await checkPublic('valide');
  // Même requête au véritable sélecteur Nilo, avec le devis lié dans le contexte.
  scan('nilo-reponse', await admin('nilo', { prompt: 'Ouvrir mon devis fictif', currentQuoteId: state.id, history: [] }));
  const sent = await Promise.all([admin('mail', mail(state)), control('mail', mail(baseline))]);
  [state, baseline] = sent.map(result => result.document);
  compare('envoye-gmail', state, baseline);
  const signedInput = await checkPublic('envoye');
  await publicLinked('portal', { token, name: 'Signataire fictif', confirm: true, decision: 'Accepté',
    consent: signedInput.consent, digest: '0'.repeat(64) }, 409);
  const accept = { name: 'Signataire fictif', confirm: true, decision: 'Accepté',
    consent: signedInput.consent, digest: signedInput.digest, ink: [[[1, 4], [8, 13]]] };
  await Promise.all([publicLinked('portal', { ...accept, token }), publicControl('portal', { ...accept, token: witnessToken })]);
  [state, baseline] = await Promise.all([admin('document/' + state.id), control('document/' + baseline.id)]);
  compare('accepte-portail', state, baseline);
  await checkPublic('accepte');
  const proofPath = 'evidence/' + state.id;
  const proof = await admin(proofPath);
  const witnessProof = await control(proofPath);
  assert.equal(JSON.stringify(proof), JSON.stringify(witnessProof));
  assert.equal(proof.signedSnapshot, JSON.stringify(signedInput.document));
  assert.equal(proof.proof.digest, sha(proof.signedSnapshot));
  assert.equal(proof.proof.at, fixedTime);
  assert.equal(proof.proof.version, signedInput.document.version);
  scan('preuve', proof);
  proofHashes.signed = proof.proof.digest;
  proofHashes.witness = witnessProof.proof.digest;

  let browserResult = null;
  if (browser) {
    const path = fileURLToPath(new URL('../scripts/check-lifecycle-browser.py', import.meta.url));
    browserResult = JSON.parse(execFileSync(process.env.RIVQO_PYTHON || 'python3', [path], {
      input: JSON.stringify([[url, tokens[0].path, adminCookie, linked.output],
        [witnessUrl, tokens[1].path, witnessCookie, witness.output]]),
      encoding: 'utf8', timeout: 90000
    }));
    assert.equal(file(linked, 'public-print.txt'), file(witness, 'public-print.txt'));
    assert.equal(file(linked, 'quote.csv'), file(witness, 'quote.csv'));
    assert.equal(file(linked, 'public-export.html'), file(witness, 'public-export.html'));
    assert.equal(readPdf(join(linked.output, 'attachment-1.pdf')), readPdf(join(witness.output, 'attachment-1.pdf')));
    for (const [channel, name] of [['pdf-public-texte', 'public-print.txt'], ['csv', 'quote.csv'], ['export-public', 'public-export.html'],
      ['cache-storage', 'cache.json'], ['portail-html', 'portal.html'], ['mesures-no-store', 'private-cache.json']]) {
      scan(channel, file(linked, name));
    }
  }

  [state, baseline] = await Promise.all([admin('status', statusInput(state, 'Archivé')), control('status', statusInput(baseline, 'Archivé'))]);
  compare('archive', state, baseline);
  await publicLinked('portal', { token }, 410);
  await publicLinked('portal', { token: '0'.repeat(64) }, 404);
  assert.equal(JSON.stringify(await admin(proofPath)), JSON.stringify(proof));
  proofHashes.archived = (await admin(proofPath)).proof.digest;

  const refusedKey = randomUUID();
  let refused = await admin('documents', create(draft(), next, refusedKey));
  refused = await admin('status', statusInput(refused, 'Validé'));
  const refusedToken = (await admin('share', { id: refused.id })).path.split('#')[1];
  refused = (await admin('mail', mail(refused))).document;
  await publicLinked('portal', { token: refusedToken, name: 'Client fictif', confirm: true, decision: 'Refusé' });
  refused = await admin('document/' + refused.id);
  const refusal = await admin(own(refused));
  assert.equal(refused.status, 'Refusé');
  assert.equal(refusal.links[0].lineKey, refusedKey);
  assert.equal(refusal.links[0].roomVersion, 3);
  assert.equal(refusal.links[0].quantity, 1155);
  await admin('evidence/' + refused.id, undefined, 404);
  versions.push({ stage: 'refuse-portail', status: refused.status, version: refused.version, links: refusal.links.length,
    timestamp: refused.updated, total: refused.total });

  const mailKey = randomUUID();
  let pending = await admin('documents', create(draft(), next, mailKey));
  pending = await admin('status', statusInput(pending, 'Validé'));
  const previous = await admin(own(pending));
  const callsBefore = rec(linked).filter(item => item.service === 'gmail').length;
  w.run(`CREATE TRIGGER reject_local_send BEFORE INSERT ON events
    WHEN NEW.target='${pending.id}' AND NEW.action='Devis · Envoyé'
    BEGIN SELECT RAISE(ABORT, 'EXP009 local failure'); END`);
  await admin('mail', mail(pending), 502);
  await admin('mail', mail(pending), 409);
  const mailRecord = w.get('SELECT state,gmail_id FROM mail_actions WHERE document_id=?', pending.id);
  assert.equal(mailRecord.state, 'à vérifier');
  assert.equal(mailRecord.gmail_id, null);
  assert.deepEqual(await admin('document/' + pending.id), pending);
  assert.deepEqual(await admin(own(pending)), previous);
  assert.equal(w.get('SELECT COUNT(*) AS n FROM revisions WHERE document_id=?', pending.id).n, pending.version);
  assert.equal(rec(linked).filter(item => item.service === 'gmail').length - callsBefore, 1);
  versions.push({ stage: 'echec-local-gmail', status: pending.status, version: pending.version, links: previous.links.length,
    timestamp: pending.updated, total: pending.total });

  async function accessCase(role, action, path, opts = {}) {
    const { cookie, data, raw, headers, status = 200 } = opts;
    const { value } = await call(url, path, { cookie, data, raw, headers, status });
    roles.push({ role, action, http: status });
    return value;
  }
  await accessCase('Anonyme', 'lire la provenance', own(state), { status: 401 });
  await accessCase('Jeton public', 'lire la provenance', own(refused), {
    headers: { Authorization: 'Bearer ' + refusedToken }, status: 401
  });
  await accessCase('Jeton public', 'lire le devis interne', 'document/' + refused.id, {
    headers: { Cookie: 'ma_session=' + refusedToken }, status: 401
  });
  await accessCase('Jeton public', 'lire la preuve', proofPath, { status: 401 });
  for (const role of ['Lecture', 'Terrain', 'Bureau', 'Administrateur']) {
    const cookie = role === 'Administrateur' ? adminCookie : await login(url, linked.logins[role]);
    const association = await accessCase(role, 'lire la provenance', own(state), { cookie });
    assert.equal(association.links[0].lineKey, key);
    const d = draft();
    const price = w.list('services').find(service => service.id === d.lines[0].serviceId).prices[0];
    d.lines[0].price = price;
    const data = create(d, next, randomUUID());
    const saved = await accessCase(role, 'enregistrer le métré', 'documents', { cookie, data, status: role === 'Lecture' ? 403 : 200 });
    if (role === 'Lecture') {
      assert.equal(w.get('SELECT id FROM documents WHERE id=?', d.id), undefined);
      continue;
    }
    assert.equal(saved.lines[0].quantity, 1155);
    assert.equal(saved.lines[0].price, price);
    if (role !== 'Administrateur') {
      const wrongPrice = { ...saved, lines: [{ ...saved.lines[0], price: price + 1 }] };
      await accessCase(role, 'imposer un prix', 'documents', { cookie, data: wrongPrice, status: 403 });
      assert.deepEqual(await admin('document/' + saved.id), saved);
    }
    for (const status of ['Validé', 'Archivé']) {
      const current = await admin('document/' + saved.id);
      await accessCase(role, status, 'status', { cookie, data: statusInput(current, status),
        status: role === 'Administrateur' ? 200 : 403 });
    }
  }
  const lecture = await login(url, linked.logins.Lecture);
  await accessCase('Lecture', 'se déconnecter', 'logout', { cookie: lecture, data: {} });
  await accessCase('Lecture déconnectée', 'lire la provenance', own(state), { cookie: lecture, status: 401 });
  const reconnected = await login(url, linked.logins.Lecture);
  await accessCase('Lecture reconnectée', 'lire la provenance', own(state), { cookie: reconnected });

  w.run('UPDATE public_links SET expires=0 WHERE document_id=?', refused.id);
  await accessCase('Jeton expiré', 'ouvrir le portail', 'portal', { data: { token: refusedToken }, status: 404 });
  const expired = await login(url, linked.logins.Terrain);
  w.run('UPDATE sessions SET expires=0 WHERE token=?', sha(expired.split('=')[1]));
  await accessCase('Session expirée', 'lire la provenance', own(state), { cookie: expired, status: 401 });
  await accessCase('Session expirée', 'enregistrer le métré', 'documents',
    { cookie: expired, data: create(draft(), next), status: 401 });
  const otherSurvey = randomUUID();
  w.run('INSERT INTO surveys VALUES(?,?)', otherSurvey, 'Seconde visite fictive');
  const wrongParent = create(draft(), next);
  wrongParent.meter.surveyId = otherSurvey;
  const rejected = await accessCase('Administrateur', 'source d’une autre visite', 'documents',
    { cookie: adminCookie, data: wrongParent, status: 422 });
  assert.equal(rejected.error, 'SOURCE_VISIT');
  assert.equal(w.get('SELECT id FROM documents WHERE id=?', wrongParent.id), undefined);
  for (const [action, options] of [
    ['origine externe', { data: target, headers: { Origin: 'https://example.invalid' }, status: 403 }],
    ['type de corps', { raw: '{}', headers: { 'Content-Type': 'text/plain' }, status: 415 }],
    ['JSON invalide', { raw: '{', status: 400 }],
    ['corps de plus de 6 Mo', { data: { notes: 'a'.repeat(6000000) }, status: 413 }],
    ['objet métré invalide', { data: { ...target, meter: [] }, status: 422 }]
  ]) await accessCase('Administrateur', action, 'documents', { ...options, cookie: adminCookie });
  await accessCase('Administrateur', 'route privée invalide', own(state) + '/extra', { cookie: adminCookie, status: 404 });
  await source(3, 2200);
  assert.equal((await admin(own(state))).links[0].quantity, 990);
  assert.deepEqual(await admin('document/' + state.id), baseline);
  assert.equal(JSON.stringify(await admin(proofPath)), JSON.stringify(proof));
  proofHashes.afterSourceCorrection = (await admin(proofPath)).proof.digest;
  scan('etat', await admin('state'));
  scan('journal-evenements', await admin('events'));
  scan('logs-techniques', linked.log());
  const calls = rec(linked);
  assert.equal(calls.filter(({ service }) => service === 'gemini').length, 1);
  assert.equal(calls.filter(({ service }) => service === 'unexpected').length, 0);
  for (const [index, call] of calls.entries()) scan(call.service + '-mock-' + index, call.payload);
  if (browser) {
    for (const name of readdirSync(linked.output).filter(file => /^attachment-\d+\.pdf$/.test(file))) {
      const text = readPdf(join(linked.output, name));
      assert.match(text, /Client fictif/);
      scan('pdf-gmail-' + name, text);
    }
  }
  assert.equal(w.get('PRAGMA foreign_keys').foreign_keys, 1);
  assert.deepEqual(w.all('PRAGMA foreign_key_check'), []);
  const mocks = calls.map(({ service }) => service);
  return { roles, versions, scans, proofHashes, browser: browserResult, mocks, mailState: mailRecord.state, mailAttemptsAfterLocalFailure: 1 };
}
