import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linksProbe } from '../src/links-probe.mjs';

export const commercialCommit = '890156e264a21f5fb2480cc4578f6efa0ac4a0b2';
const folder = fileURLToPath(new URL('../../../../../', import.meta.url));
const read = path => readFileSync(new URL('../' + path, import.meta.url));
const hashes = JSON.parse(read('evidence/EXP-001/hashes.json'));
const bytes = read('datasets/DS-08.json');
export const fixtureHash = createHash('sha256').update(bytes).digest('hex');
assert.equal(fixtureHash, hashes['datasets/DS-08.json']);
export const fixture = JSON.parse(bytes);
export const ab = fixture.cases.find(item => item.id === 'L-AB');
export const secretNote = 'PLAN-DE-TEST-INTERNE-EXP008';

export async function makeCommercialClone(parent = tmpdir(), includeHistoricalTests = false) {
  const path = mkdtempSync(join(parent, 'rivqo-exp008-'));
  try {
    const paths = includeHistoricalTests ? [] : ['src', 'migrations', 'web', 'package.json'];
    const archive = execFileSync('git', ['archive', commercialCommit, ...paths],
      { cwd: folder, maxBuffer: 32 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-'], { cwd: path, input: archive });
    execFileSync('git', ['apply', fileURLToPath(new URL('../experiments/EXP-008-workspace.patch', import.meta.url))],
      { cwd: path });
    const load = relative => import(pathToFileURL(join(path, relative)));
    const [{ openStore }, workspaceModule, { fixedTier }] = await Promise.all([
      load('src/store.js'), load('src/workspace.js'), load('web/pricing.js')
    ]);
    return { path, openStore, ...workspaceModule, fixedTier, close: () => rmSync(path, { recursive: true, force: true }) };
  } catch (error) {
    rmSync(path, { recursive: true, force: true });
    throw error;
  }
}

export function sampleDraft(lines, id = randomUUID()) {
  return {
    id, version: 0, title: 'Devis fictif', site: '', client: { name: 'Client de test' },
    issued: '2026-01-01', valid: '2099-12-30', terms: '', notes: '', discount: 0, deposit: 0, lines
  };
}

export const sampleLine = (quantity = ab.old_quantity_cent) => ({
  label: 'Pose de faïence', lot: 'Bain', unit: 'm²', quantity, price: ab.price_cent,
  tax: ab.tax_bp, tier: 0, serviceId: 's9'
});

const wall = id => ({ op: 'wall', id });
const area = pose => ({
  op: 'mul',
  left: { op: 'add', left: wall('a'), right: wall('b') },
  right: { op: 'literal', value: pose, unit: 'mm' }
});

export function lab(clone, { checkpoint, carryRevisionBindings = false, filename = ':memory:' } = {}) {
  const store = clone.openStore(filename);
  store.db.exec('PRAGMA foreign_keys=ON');
  const w = clone.workspace(store.db);
  const sql = read('experiments/EXP-008-009.sql').toString('utf8');
  store.db.exec(sql);
  if (carryRevisionBindings) store.db.exec(read('experiments/EXP-009-revisions.sql').toString('utf8'));
  w.run('UPDATE settings SET data=? WHERE id=1', JSON.stringify({ name: 'Entreprise fictive EXP-008' }));
  const roles = ['Administrateur', 'Bureau', 'Terrain', 'Lecture'];
  const actors = Object.fromEntries(roles.map((role, index) => {
    const id = Number(w.run('INSERT INTO users(name,login,hash,role) VALUES(?,?,?,?)',
      'Utilisateur fictif ' + role, 'test-exp008-' + index, 'aucune-session', role).lastInsertRowid);
    return [role, id];
  }));
  const p = linksProbe(w, { document: clone.document, uuid: clone.uuid, fixedTier: clone.fixedTier, checkpoint, carryRevisionBindings });
  const surveyId = randomUUID(), roomId = randomUUID(), calcId = randomUUID();
  w.run('INSERT INTO surveys VALUES(?,?)', surveyId, secretNote);
  const data = { roomId, ceilingMm: 2500, walls: [{ id: 'a', mm: 3000 }, { id: 'b', mm: 2500 }], secretNote };
  const saveSource = (baseVersion, pose, basis) => p.saveSource({
    surveyId, roomId, calcId, baseVersion, expression: area(pose), data, basis
  });
  const meter = (links, fields = {}) => ({ requestId: randomUUID(), links, ...fields });
  const apply = (source, lineKey, ordinal = 0, previousOrdinal) => ({
    action: 'apply', lineKey, ordinal, source, confirm: true, ...(previousOrdinal !== undefined && { previousOrdinal })
  });
  const admin = actors.Administrateur;
  async function createLinked(source, lines = [sampleLine()]) {
    const keys = lines.map(() => randomUUID());
    const draft = await p.save(admin, {
      draft: sampleDraft(lines), meter: meter(keys.map((key, i) => apply(source, key, i)), { surveyId, confirmSurvey: true })
    });
    return { draft, keys };
  }
  return { db: store.db, w, p, actors, admin, surveyId, roomId, calcId, meter, apply, createLinked, saveSource,
    close: store.close };
}
