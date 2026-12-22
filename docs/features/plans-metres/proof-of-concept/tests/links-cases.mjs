import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { sampleDraft, sampleLine, ab, secretNote, fixture } from '../scripts/links-fixture.mjs';

const err = (code, status = 409) => ({ code, status });
const snapshot = (t, id, version) =>
  t.w.get('SELECT snapshot FROM revisions WHERE document_id=? AND version=?', id, version).snapshot;
const keep = (lineKey, ordinal) => ({ action: 'keep', lineKey, ordinal });
const update = (t, draft, meter) => t.p.save(t.admin, { draft, meter });
const claims = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function independentDrafts(t) {
  const first = await t.saveSource(0, 1800);
  const a = await t.createLinked(first), b = await t.createLinked(first);
  assert.equal(a.draft.total, ab.expected_old_total_cent);
  assert.equal(b.draft.total, ab.expected_old_total_cent);
  const oldA = snapshot(t, a.draft.id, a.draft.version);
  const oldB = snapshot(t, b.draft.id, b.draft.version);
  const newer = await t.saveSource(1, 2000);
  for (const { draft } of [a, b]) {
    const link = t.p.compare(t.admin, draft.id, draft.version).links[0];
    assert.equal(link.status, 'changed');
    assert.equal(link.quantity, ab.old_quantity_cent);
    assert.equal(link.currentQuantity, ab.new_quantity_cent);
    assert.equal(t.w.findDoc(draft.id).total, ab.expected_old_total_cent);
  }
  await assert.rejects(update(t, a.draft, t.meter([t.apply(first, a.keys[0])])), err('SOURCE_CHANGED'));
  assert.throws(() => t.p.validate(t.admin, b.draft.id, b.draft.version), err('SOURCE_CHANGED'));
  const request = t.meter([t.apply(newer, a.keys[0])]);
  const confirmed = await update(t, a.draft, request);
  assert.deepEqual(await update(t, a.draft, request), confirmed);
  await assert.rejects(update(t, { ...a.draft, title: 'Autre devis' }, request), err('REQUEST_REUSED'));
  assert.equal(confirmed.total, ab.expected_updated_A_total_cent);
  assert.deepEqual(confirmed.lines[0], { ...a.draft.lines[0], quantity: ab.new_quantity_cent });
  assert.equal(t.w.findDoc(b.draft.id).lines[0].quantity, ab.old_quantity_cent);
  assert.equal(t.w.findDoc(b.draft.id).total, ab.expected_old_total_cent);
  assert.equal(t.p.compare(t.admin, b.draft.id, b.draft.version).links[0].status, 'changed');
  assert.equal(snapshot(t, a.draft.id, a.draft.version), oldA);
  assert.equal(snapshot(t, b.draft.id, b.draft.version), oldB);
  const stored = t.w.get('SELECT data FROM documents WHERE id=?', confirmed.id).data;
  for (const marker of [secretNote, t.surveyId, t.roomId, t.calcId, a.keys[0], newer.sourceHash]) {
    assert.ok(!JSON.stringify(confirmed).includes(marker));
    assert.ok(!stored.includes(marker));
    assert.ok(!snapshot(t, confirmed.id, confirmed.version).includes(marker));
  }
  const validated = t.p.validate(t.admin, confirmed.id, confirmed.version);
  assert.equal(validated.status, 'Validé');
  assert.equal(t.p.compare(t.admin, validated.id, validated.version).links[0].lineKey, a.keys[0]);
  assert.throws(() => t.p.validate(t.actors.Bureau, b.draft.id, b.draft.version), err('ROLE', 403));
  return { quantityA: confirmed.lines[0].quantity, quantityB: t.w.findDoc(b.draft.id).lines[0].quantity,
    totalA: confirmed.total, totalB: b.draft.total, price: confirmed.lines[0].price,
    staleValidationBlocked: true, legacySnapshotsIntact: true, privateMarkersInCommercialJson: 0 };
}

export async function identicalLines(t) {
  const source = await t.saveSource(0, 1800);
  const { draft, keys } = await t.createLinked(source, [sampleLine(), sampleLine()]);
  assert.deepEqual(draft.lines[0], draft.lines[1]);
  await assert.rejects(t.p.save(t.admin, { draft }), err('LINK_MAP_REQUIRED'));
  await assert.rejects(update(t, draft, t.meter([keep(keys[0], 0)])), err('LINK_MAP_REQUIRED'));
  await assert.rejects(update(t, draft, t.meter([keep(keys[0], 0), keep(keys[1], 0)])), err('LINE_ORDINAL', 422));
  const first = snapshot(t, draft.id, draft.version);
  const swapped = await update(t, draft, t.meter([keep(keys[0], 1), keep(keys[1], 0)]));
  const original = t.p.compare(t.admin, draft.id, draft.version);
  const reordered = t.p.compare(t.admin, swapped.id, swapped.version);
  assert.deepEqual(original.links.map(link => link.lineKey), keys);
  assert.deepEqual(reordered.links.map(link => link.lineKey), [...keys].reverse());
  const copy = await t.p.save(t.admin, { draft: sampleDraft(swapped.lines) });
  assert.deepEqual(t.p.compare(t.admin, copy.id, copy.version), { surveyId: null, links: [] });
  assert.deepEqual(copy.lines, swapped.lines);
  const withTwin = await update(t, { ...swapped, lines: [...swapped.lines, { ...swapped.lines[0] }] },
    t.meter([keep(keys[0], 1), keep(keys[1], 0)]));
  assert.deepEqual(withTwin.lines[2], withTwin.lines[0]);
  assert.deepEqual(t.p.compare(t.admin, withTwin.id, withTwin.version).links.map(link => link.ordinal), [0, 1]);
  const subset = { ...withTwin, lines: [withTwin.lines[0]] };
  const detached = { action: 'detach', lineKey: keys[1], ordinal: 0 };
  const removed = { action: 'remove', lineKey: keys[0] };
  await assert.rejects(update(t, subset, t.meter([removed, detached])), err('DETACH_CONFIRM'));
  const updated = await update(t, subset, t.meter([removed, { ...detached, confirm: true }]));
  assert.deepEqual(updated.lines, subset.lines);
  assert.deepEqual(t.p.compare(t.admin, updated.id, updated.version), { surveyId: t.surveyId, links: [] });
  assert.equal(snapshot(t, draft.id, draft.version), first);
  return { stableReorderedKeys: 2, copyLinks: 0, duplicatedLineHasNoLink: true, detachedQuantity: updated.lines[0].quantity,
    detachedPrice: updated.lines[0].price, legacyWithoutMappingRejected: true };
}

export async function unlinkRoles(t) {
  const source = await t.saveSource(0, 1800);
  const authorized = [], denied = [];
  for (const role of fixture.cases.find(item => item.id === 'L-unlink').actor_roles) {
    const { draft, keys } = await t.createLinked(source);
    const before = snapshot(t, draft.id, draft.version);
    const envelope = t.meter([], { action: 'unlinkSurvey', surveyId: t.surveyId, confirm: true });
    if (role === 'Lecture') {
      assert.equal(t.p.compare(t.actors[role], draft.id, draft.version).links[0].lineKey, keys[0]);
      await assert.rejects(t.p.save(t.actors[role], { draft, meter: envelope }), err('ROLE', 403));
      denied.push(role);
      continue;
    }
    await assert.rejects(t.p.save(t.actors[role], { draft, meter: { ...envelope, confirm: false } }), err('UNLINK_CONFIRM'));
    const changed = { ...draft, lines: [{ ...draft.lines[0], quantity: draft.lines[0].quantity + 1 }] };
    await assert.rejects(t.p.save(t.actors[role], { draft: changed, meter: envelope }), err('UNLINK_LINES'));
    const saved = await t.p.save(t.actors[role], { draft, meter: envelope });
    assert.deepEqual(saved.lines, draft.lines);
    assert.deepEqual(t.p.compare(t.admin, saved.id, saved.version), { surveyId: null, links: [] });
    assert.equal(t.p.compare(t.admin, draft.id, draft.version).links[0].lineKey, keys[0]);
    assert.equal(snapshot(t, draft.id, draft.version), before);
    authorized.push(role);
  }
  return { authorized, denied, commercialLinesUnchanged: true };
}

export async function sourceAndTerms(t) {
  await assert.rejects(t.saveSource(0, 1800, 'estimated'), err('ESTIMATION_POLICY', 422));
  const source = await t.saveSource(0, 1800);
  const draft = await t.p.save(t.admin, { draft: sampleDraft([sampleLine(100)]) });
  const key = randomUUID();
  await assert.rejects(update(t, draft, t.meter([], { surveyId: t.surveyId })), err('SURVEY_CONFIRM'));
  const attached = await update(t, draft, t.meter([], { surveyId: t.surveyId, confirmSurvey: true }));
  assert.deepEqual(t.p.compare(t.admin, attached.id, attached.version), { surveyId: t.surveyId, links: [] });
  const badPrice = { ...attached, lines: [{ ...attached.lines[0], price: 1 }] };
  await assert.rejects(update(t, badPrice, t.meter([t.apply(source, key, 0, 0)])), err('LINE_TERMS', 422));
  const badUnit = sampleDraft([{ ...sampleLine(), unit: 'ml' }]);
  await assert.rejects(update(t, badUnit, t.meter([t.apply(source, key)], { surveyId: t.surveyId, confirmSurvey: true })),
    err('UNIT', 422));
  const full = sampleDraft(Array.from({ length: 151 }, () => sampleLine()));
  await assert.rejects(update(t, full, t.meter([], { surveyId: t.surveyId, confirmSurvey: true })), { status: 400 });
  const linked = await update(t, attached, t.meter([t.apply(source, key, 0, 0)]));
  assert.equal(linked.lines[0].price, ab.price_cent);
  assert.equal(linked.lines[0].quantity, ab.old_quantity_cent);

  const unrelated = randomUUID();
  t.w.run('INSERT INTO surveys VALUES(?,?)', unrelated, 'Visite fictive distincte');
  await assert.rejects(update(t, linked, t.meter([], { surveyId: unrelated })), err('SURVEY', 422));
  const differentDraft = sampleDraft([sampleLine()]);
  await assert.rejects(update(t, differentDraft, t.meter([t.apply(source, randomUUID())],
    { surveyId: unrelated, confirmSurvey: true })), err('SOURCE_VISIT', 422));

  // Une archive survient pendant le calcul asynchrone, avant la prise de verrou.
  const scheduled = update(t, linked, t.meter([t.apply(source, key)]));
  const archived = t.p.archiveSource(t.roomId, source.roomVersion, true);
  await assert.rejects(scheduled, err('SOURCE_CHANGED'));
  assert.equal(t.p.compare(t.admin, linked.id, linked.version).links[0].status, 'archived');
  assert.equal(t.w.findDoc(linked.id).version, linked.version);
  t.p.archiveSource(t.roomId, archived, false);
  assert.equal(t.p.compare(t.admin, linked.id, linked.version).links[0].status, 'current');

  // Deux confirmations de même version. Une seule écriture commerciale doit aboutir.
  const newer = await t.saveSource(3, 2000);
  const start = performance.now();
  const raced = await Promise.allSettled([
    update(t, linked, t.meter([t.apply(newer, key)])),
    update(t, linked, t.meter([t.apply(newer, key)]))
  ]);
  assert.equal(raced.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(raced.find(item => item.status === 'rejected').reason.code, 'DOCUMENT_VERSION');
  assert.equal(t.w.findDoc(linked.id).version, linked.version + 1);
  return { archivedSourceBlocked: true, restoredSourceCompared: true, concurrentWrites: 1,
    competingWritesRejected: 1, elapsedMs: performance.now() - start, estimationBlocked: true };
}

const trackedTables = ['documents', 'revisions', 'events', 'survey_documents', 'measure_links',
  'meter_requests', 'room_revisions', 'rooms', 'sqlite_sequence'];

function dbSnapshot(t) {
  return Object.fromEntries(trackedTables.map(name => [name, t.w.all('SELECT * FROM ' + name + ' ORDER BY rowid')]));
}

export async function atomicFailures(t, checkpoints) {
  const old = await t.saveSource(0, 1800);
  const { draft, keys } = await t.createLinked(old);
  const source = await t.saveSource(1, 2000);
  const command = t.meter([t.apply(source, keys[0])]);
  const before = dbSnapshot(t);
  const triggered = [];
  for (const stage of fixture.cases.find(item => item.id === 'L-fault').fault_points) {
    checkpoints.arm(stage, t.db);
    try {
      await assert.rejects(update(t, draft, command), { message: new RegExp(stage) });
      triggered.push({ stage, before: claims(before), after: claims(dbSnapshot(t)) });
      assert.deepEqual(dbSnapshot(t), before);
    } finally {
      checkpoints.disarm(t.db);
    }
  }
  assert.equal(t.w.get('SELECT count(*) AS n FROM meter_requests').n, 1);
  const recovered = await update(t, draft, command);
  assert.equal(recovered.total, ab.expected_updated_A_total_cent);
  assert.equal(t.w.get('SELECT count(*) AS n FROM meter_requests').n, 2);
  assert.deepEqual(t.w.all('PRAGMA foreign_key_check'), []);
  assert.equal(t.w.get('PRAGMA integrity_check').integrity_check, 'ok');
  return { rollbacks: triggered.length, correctRetry: true, foreignKeyViolations: 0, triggered };
}

export function faultControls() {
  let phase;
  return {
    arm(stage, db) {
      phase = stage;
      if (stage === 'after document') {
        db.exec(`CREATE TEMP TRIGGER exp008_document AFTER UPDATE ON main.documents
          WHEN NOT EXISTS (SELECT 1 FROM revisions WHERE document_id=NEW.id AND version=NEW.version)
          BEGIN SELECT RAISE(ABORT,'after document'); END;`);
      }
      if (stage === 'after revision trigger') {
        db.exec(`CREATE TEMP TRIGGER exp008_revision AFTER INSERT ON main.revisions
          WHEN EXISTS (SELECT 1 FROM documents WHERE id=NEW.document_id AND version=NEW.version)
          BEGIN SELECT RAISE(ABORT,'after revision trigger'); END;`);
      }
    },
    disarm(db) {
      db.exec('DROP TRIGGER IF EXISTS temp.exp008_document; DROP TRIGGER IF EXISTS temp.exp008_revision');
      phase = undefined;
    },
    checkpoint(stage) {
      if (stage === phase) throw new Error(stage);
    }
  };
}
