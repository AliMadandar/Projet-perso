// Exécuter avec le répertoire de l'archive de référence pour seul argument.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const fromArchive = path => import(pathToFileURL(resolve(process.argv[2], path)));
const { openStore } = await fromArchive('src/store.js');
const { workspace } = await fromArchive('src/workspace.js');
const { portal } = await fromArchive('src/portal.js');
const store = openStore(':memory:');
try {
  const w = workspace(store.db);
  const p = portal(w);
  const draft = w.save({
    id: '10000000-0000-4000-8000-000000000001', version: 0,
    title: 'Témoin synthétique', site: '', client: { name: 'Client fictif' },
    issued: '2026-01-01', valid: '2099-02-01', discount: 0, deposit: 0,
    lines: [{ label: 'Carrelage', lot: 'Cuisine', unit: 'm²', tier: 0,
      quantity: 125, price: 4099, tax: 1000, serviceId: 's1' }]
  }, 'Terrain');
  const approved = w.status(draft.id, 'Validé', draft.version, 'Bureau');
  const sent = w.status(draft.id, 'Envoyé', approved.version, 'Bureau');
  const token = p.create(draft.id, 'Bureau').path.split('#')[1];
  const view = p.view(token);
  assert.deepEqual(view.document, sent);
  p.reply(token, { name: 'Client fictif', confirm: true, decision: 'Accepté',
    digest: view.digest, consent: view.consent });
  const signed = w.findDoc(draft.id);
  const snapshot = w.get('SELECT snapshot FROM signatures WHERE document_id=?', draft.id);
  assert.deepEqual(JSON.parse(snapshot.snapshot), sent);
  assert.equal(signed.signature.digest, view.digest);
  const versions = w.all('SELECT version,status FROM revisions WHERE document_id=? ORDER BY version', draft.id);
  assert.deepEqual(versions.map(row => row.status), ['Brouillon', 'Validé', 'Envoyé', 'Accepté']);
  assert.equal(sent.total, 5636);
  console.log(JSON.stringify({ number: draft.number, unitPriceCents: sent.lines[0].price,
    quantityHundredths: sent.lines[0].quantity, totalCents: sent.total, versions,
    portalVersion: view.document.version, signedSnapshotMatches: true }, null, 2));
} finally {
  store.close();
}
