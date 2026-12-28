import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';
import { ab, commercialCommit, fixtureHash as ds08Hash, makeCommercialClone, sampleDraft, sampleLine } from './links-fixture.mjs';
import { call, env, readFixture } from './lifecycle-fixture.mjs';
import { addedMigrations, addMigrations, bootClone, loadClone, makeSigned, privateFixture, privateTables,
  seedHistorical, serveRestored } from './restore-fixture.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const fileHash = path => sha(readFileSync(path));
const ds12 = readFixture('datasets/DS-12.json');
const ds12Hash = sha(ds12);
assert.equal(ds12Hash, JSON.parse(readFixture('evidence/EXP-001/hashes.json'))['datasets/DS-12.json']);
assert.ok(JSON.parse(ds12).cases.some(item => item.id === 'P-restore'));
const root = new URL('../../../../../', import.meta.url);

function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);
    const schema = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all();
    const tables = {};
    for (const { type, name } of schema) {
      if (type !== 'table') continue;
      const rows = db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"')
        .all().map(row => JSON.stringify(row)).sort();
      tables[name] = { count: rows.length, sha256: sha(JSON.stringify(rows)) };
    }
    const migrations = db.prepare('SELECT name FROM migrations ORDER BY name').all().map(row => row.name);
    return { schemaSha256: sha(JSON.stringify(schema)), tableSha256: sha(JSON.stringify(tables)), tables, migrations,
      integrity: 'ok', foreignKeysEnabled: true, foreignKeyErrors: 0 };
  } finally { db.close(); }
}

function inspectMigration(before, after) {
  assert.deepEqual(after.migrations, [...before.migrations, ...addedMigrations]);
  for (const [table, content] of Object.entries(before.tables)) {
    if (table !== 'migrations') assert.deepEqual(after.tables[table], content, table);
  }
  assert.deepEqual(Object.keys(after.tables).filter(name => !(name in before.tables)).sort(), privateTables.toSorted());
  for (const table of privateTables) assert.equal(after.tables[table].count, 0);
  assert.notEqual(after.schemaSha256, before.schemaSha256);
}

async function sqliteCopy(source, target, options = {}) {
  closeSync(openSync(target, 'wx', 0o600));
  const reader = new DatabaseSync(source, { readOnly: true });
  try { return await backup(reader, target, options); } finally { reader.close(); }
}

function commercialCopy(clone, source, target) {
  return execFileSync(process.execPath, ['scripts/backup.js', target], {
    cwd: clone.path, env: { ...env, DB_PATH: source }, encoding: 'utf8', stdio: 'pipe', timeout: 15000
  });
}

async function measuredCopy(label, path, run, timings, operation) {
  const begin = performance.now();
  await operation();
  const elapsedMs = performance.now() - begin;
  const completed = Date.now();
  const details = { run, label, bytes: statSync(path).size, elapsedMs, completedUtc: new Date(completed).toISOString(),
    sha256: fileHash(path) };
  timings.push(details);
  return details;
}

function simulateLegacy(clone, filename, linked) {
  const store = clone.openStore(filename);
  try {
    const w = clone.workspace(store.db);
    if (!linked) {
      const probe = w.save(sampleDraft([sampleLine()]), 'Ancien serveur de test');
      assert.equal(probe.version, 1);
      assert.equal(w.get('SELECT COUNT(*) AS n FROM survey_documents').n, 0);
      return;
    }
    assert.equal(w.findDoc(linked.id).version, linked.version);
    for (const attempt of [
      () => w.save({ ...linked, title: 'Écriture ancienne refusée' }, 'Ancien serveur de test'),
      () => w.save(sampleDraft([sampleLine()]), 'Ancien serveur de test'),
      () => w.status(linked.id, 'Validé', linked.version, 'Ancien serveur de test'),
      () => w.run('DELETE FROM documents WHERE id=?', linked.id)
    ]) assert.throws(attempt, /MEASURES_WRITER_REQUIRED/);
  } finally { store.close(); }
}

async function verifyRestored(candidate, filename, baseline, historical, linked, openDraft, overlap) {
  const stateBefore = inspect(filename);
  assert.deepEqual(stateBefore, baseline);
  const srv = await serveRestored(candidate, filename);
  try {
    assert.deepEqual(inspect(filename), baseline, 'Redémarrage de l’instance restaurée');
    const cookie = await srv.authenticate();
    assert.ok(cookie);
    const get = path => call(srv.origin, path, { cookie }).then(result => result.value);
    const save = ({ draft, meter }, status = 200) =>
      call(srv.origin, 'documents', { cookie, data: { ...draft, meter }, status }).then(result => result.value);
    const oldPublic = (await call(srv.origin, 'portal', { data: { token: historical.signed.token } })).value;
    assert.deepEqual(oldPublic.document, historical.signed.result);
    assert.equal(oldPublic.digest, sha(JSON.stringify(historical.signed.result)));
    for (const signed of [historical.signed, linked]) {
      const id = signed.result.id;
      const proof = await get('evidence/' + id);
      assert.equal(proof.proof.digest, sha(proof.signedSnapshot));
      assert.deepEqual(proof.proof, signed.result.signature);
      assert.deepEqual(await get('document/' + id), signed.result);
    }
    const dot = await get('document/' + openDraft.result.id);
    assert.equal(dot.version, overlap?.receipt.version ?? openDraft.result.version);
    assert.equal(dot.lines[0].quantity, ab.old_quantity_cent);
    const links = await get('document-measures/' + linked.result.id + '/' + linked.result.version);
    assert.equal(links.links.length, 1);
    assert.equal(links.links[0].quantity, ab.old_quantity_cent);
    assert.equal(links.links[0].roomVersion, 1);
    const beforeReplay = inspect(filename);
    assert.equal((await save({ draft: dot }, 409)).error, 'LINK_MAP_REQUIRED');
    assert.deepEqual(await save(openDraft.input), openDraft.result);
    assert.deepEqual(await save(openDraft.input), openDraft.result);
    if (overlap) assert.deepEqual(await save(overlap.command), overlap.receipt);
    assert.deepEqual(inspect(filename), beforeReplay, 'Rejeu HTTP sans mutation');
    return { oldSignedProofMatches: true, linkedSignedProofMatches: true, savedReceiptReplayed: true, legacyClientBlocked: true };
  } finally { await srv.close(); }
}

async function singleRun({ legacy, candidate, faulty, openCandidate }, directory, run, timings) {
  const file = name => join(directory, name + '.sqlite');
  const source = file('source-008'), pre = file('before-migration'), target = file('candidate');
  const historical = await seedHistorical(legacy, source);
  const prior = inspect(source);
  const backupBefore = await measuredCopy('sauvegarde-008', pre, run, timings, () => commercialCopy(legacy, source, pre));
  assert.deepEqual(inspect(pre), prior);
  assert.throws(() => commercialCopy(legacy, source, pre), error => /EEXIST/.test(String(error.stderr)));
  assert.equal(fileHash(pre), backupBefore.sha256);

  const corrupt = file('migration-failure');
  await sqliteCopy(pre, corrupt);
  assert.throws(() => bootClone(faulty, corrupt), error => /table rooms already exists/.test(String(error.stderr)));
  const rolledBack = inspect(corrupt);
  assert.deepEqual(rolledBack, prior, 'Rollback de la migration et de sa table de suivi');
  bootClone(candidate, corrupt);
  const recovered = inspect(corrupt);
  inspectMigration(prior, recovered);

  await sqliteCopy(pre, target);
  bootClone(candidate, target);
  const migrated = inspect(target);
  inspectMigration(prior, migrated);
  assert.deepEqual(migrated, recovered);
  bootClone(candidate, target);
  assert.deepEqual(inspect(target), migrated, 'Second démarrage sans changement');
  const backwards = file('legacy-before-link');
  await sqliteCopy(target, backwards);
  simulateLegacy(legacy, backwards);
  assert.equal(inspect(backwards).tables.documents.count, migrated.tables.documents.count + 1);

  const store = openCandidate(target);
  let holdFault = false;
  try {
    assert.equal(store.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    const t = privateFixture(candidate, store.db, historical, stage => {
      if (holdFault && stage === 'after receipt') throw Error('EXP014_WRITE_ABORT');
    });
    const first = await t.saveSource(0, 1800);
    const { portal } = await loadClone(candidate, 'src/portal.js');
    const linkedDraft = await t.attach(first);
    const linked = makeSigned(t.w, portal(t.w), linkedDraft.result,
      () => t.p.validate(historical.id, linkedDraft.result.id, linkedDraft.result.version));
    const draft = await t.attach(first);
    const second = await t.saveSource(1, 2000);
    assert.equal(second.roomVersion, 2);
    assert.equal(t.p.compare(historical.id, linked.result.id, linked.result.version).links[0].status, 'changed');
    assert.equal(t.w.findDoc(linked.result.id).lines[0].quantity, ab.old_quantity_cent);
    assert.equal(t.w.findDoc(linked.result.id).total, historical.signed.result.total);
    assert.throws(() => t.w.run('UPDATE survey_documents SET survey_id=? WHERE document_id=? AND version=?', randomUUID(),
      draft.result.id, draft.result.version), /FOREIGN KEY constraint failed/);

    const copiesBeforeFailure = inspect(target);
    simulateLegacy(legacy, target, draft.result);
    assert.deepEqual(inspect(target), copiesBeforeFailure, 'Ancien binaire bloqué avant modification de devis');
    holdFault = true;
    try {
      await assert.rejects(t.save(t.keep(draft, 'Écriture interrompue')), /EXP014_WRITE_ABORT/);
    } finally { holdFault = false; }
    assert.deepEqual(inspect(target), copiesBeforeFailure, 'Rollback du devis, de la révision, du lien, du reçu et de l’événement');

    const stable = file('backup-after-failure');
    const backupAfter = await measuredCopy('sauvegarde-009-apres-echec', stable, run, timings,
      () => commercialCopy(legacy, target, stable));
    const quiescent = inspect(stable);
    assert.deepEqual(quiescent, copiesBeforeFailure);
    assert.ok(quiescent.tables.measure_links.count > 0 && quiescent.tables.meter_requests.count > 0);
    const restoreStart = performance.now();
    const restoreAgeMs = Date.now() - Date.parse(backupAfter.completedUtc);
    const restored = file('restored-after-failure');
    await measuredCopy('copie-de-restauration-009', restored, run, timings, () => sqliteCopy(stable, restored));
    const api = await verifyRestored(candidate, restored, quiescent, historical, linked, draft);
    const verifiedRestoreMs = performance.now() - restoreStart;
    assert.equal(fileHash(stable), backupAfter.sha256);

    // L'écriture reçoit réellement son accusé pendant une sauvegarde par étapes.
    const livePath = file('backup-live');
    let during, pagesAtWrite;
    const liveCommand = t.keep(draft, 'Mise à jour reçue pendant la sauvegarde');
    const liveBackup = await measuredCopy('sauvegarde-009-en-activite', livePath, run, timings,
      () => sqliteCopy(target, livePath, {
        rate: 1,
        progress({ remainingPages }) {
          if (during || remainingPages === 0) return;
          pagesAtWrite = remainingPages;
          during = t.save(liveCommand).then(value => ({ value }), error => ({ error }));
        }
      }));
    assert.ok(during && pagesAtWrite > 0, 'Écriture effectuée avant la dernière page du backup');
    const outcome = await during;
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.value.version, draft.result.version + 1);
    const afterWrite = inspect(target);
    assert.notEqual(afterWrite.tableSha256, quiescent.tableSha256);
    const live = inspect(livePath);
    // SQLite choisit le point de cohérence. Toute combinaison partielle échoue.
    const backupIncludesWrite = live.tableSha256 === afterWrite.tableSha256;
    assert.deepEqual(live, backupIncludesWrite ? afterWrite : quiescent);
    const liveRestore = file('restored-live');
    const liveStart = performance.now();
    await measuredCopy('copie-de-restauration-active', liveRestore, run, timings, () => sqliteCopy(livePath, liveRestore));
    const overlap = backupIncludesWrite ? { command: liveCommand, receipt: outcome.value } : undefined;
    await verifyRestored(candidate, liveRestore, live, historical, linked, draft, overlap);
    const liveRestoreVerifiedMs = performance.now() - liveStart;
    assert.equal(fileHash(livePath), liveBackup.sha256);

    return { run, before: prior, migrationRollback: rolledBack, migration: migrated,
      sameSecondStartup: true, legacyBeforeLinkWritable: true, legacyAfterLinkDocumentWritesBlocked: 4,
      postFailure: quiescent, liveSnapshot: live, pagesAtWrite, backupIncludesWrite, verifiedRestoreMs, liveRestoreVerifiedMs,
      restoreAgeMs, ...api };
  } finally { store.close(); }
}

export async function runRestoreExperiment(output, { repetitions = 3 } = {}) {
  const temporary = mkdtempSync(join(output, 'exp014-fixtures-'));
  const timings = [], runs = [], clones = [];
  let blank;
  try {
    for (let i = 0; i < 3; i++) clones.push(await makeCommercialClone(temporary, true));
    const [legacy, candidate, faulty] = clones;
    addMigrations(candidate);
    addMigrations(faulty, { fault: true });
    const { openStore: openCandidate } = await import(pathToFileURL(join(candidate.path, 'src/store.js')).href + '?exp014');
    const blankPath = join(temporary, 'blank.sqlite');
    bootClone(candidate, blankPath);
    blank = inspect(blankPath);
    assert.deepEqual(blank.migrations.slice(-addedMigrations.length), addedMigrations);
    assert.ok(privateTables.every(table => blank.tables[table].count === 0));
    bootClone(candidate, blankPath);
    assert.deepEqual(inspect(blankPath), blank);
    for (let run = 1; run <= repetitions; run++) {
      const directory = mkdtempSync(join(temporary, 'run-' + run + '-'));
      try { runs.push(await singleRun({ legacy, candidate, faulty, openCandidate }, directory, run, timings)); }
      finally { rmSync(directory, { recursive: true, force: true }); }
    }
  } finally {
    for (const clone of clones) clone.close();
    rmSync(temporary, { recursive: true, force: true });
  }

  const write = (file, contents) => writeFileSync(join(output, file), contents);
  const summary = { experiment: 'EXP-014', source: 'SYNTHETIC', node: process.version, sqlite: process.versions.sqlite,
    os: process.platform, arch: process.arch, commercialCommit,
    baseRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    fixtures: { DS08: ds08Hash, DS12: ds12Hash },
    experimentSources: Object.fromEntries(['scripts/restore-experiment.mjs', 'scripts/restore-fixture.mjs',
      'experiments/EXP-014-writer-guard.sql'].map(path => [path, sha(readFixture(path))])),
    status: 'PASS', repetitions: runs.length, doubleStartupIdempotent: true, ddlFaultRolledBack: true, legacyWritesBlocked: true,
    maxVerifiedRestoreMs: Math.max(...runs.flatMap(row => [row.verifiedRestoreMs, row.liveRestoreVerifiedMs])),
    maxObservedBackupAgeMs: Math.max(...runs.map(row => row.restoreAgeMs)), liveBackupsIncludingConcurrentWrite: runs.filter(row => row.backupIncludesWrite).length };
  assert.ok(summary.maxVerifiedRestoreMs <= 4 * 60 * 60 * 1000 && summary.maxObservedBackupAgeMs <= 24 * 60 * 60 * 1000);
  write('comparisons.json', JSON.stringify({ summary, blank, runs }, null, 2) + '\n');
  write('schema-hash.txt', ['vierge dès les migrations ' + blank.schemaSha256,
    ...runs.flatMap(row => [row.run + ' avant ' + row.before.schemaSha256,
      row.run + ' après échec ' + row.migrationRollback.schemaSha256, row.run + ' après migration ' + row.migration.schemaSha256])].join('\n') + '\n');
  write('backup.sha256', timings.map(row => row.sha256 + '  ' + row.run + '-' + row.label + '.sqlite').join('\n') + '\n');
  write('restore-times.csv', 'run,operation,bytes,ms,completed_utc,sha256\n' +
    timings.map(row => [row.run, row.label, row.bytes, row.elapsedMs, row.completedUtc, row.sha256].join(',')).join('\n') +
    '\n' + runs.flatMap(row => [[row.run, 'rto-verifie-hors-ecriture', '', row.verifiedRestoreMs],
      [row.run, 'rto-verifie-sauvegarde-active', '', row.liveRestoreVerifiedMs], [row.run, 'age-du-backup', '', row.restoreAgeMs]])
      .map(row => row.join(',') + ',,').join('\n') + '\n');
  write('integrity.txt', ['base vierge migrée: integrity_check=ok / foreign_key_check=0',
    ...runs.map(row => 'run ' + row.run + ': base historique, rollback, migration, sauvegardes et restaurations vérifiés / FK=0')].join('\n') + '\n');
  return summary;
}
