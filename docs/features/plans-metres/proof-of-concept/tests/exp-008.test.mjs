import { after, before, test } from 'node:test';
import { lab, makeCommercialClone } from '../scripts/links-fixture.mjs';
import { atomicFailures, faultControls, identicalLines, independentDrafts, sourceAndTerms, unlinkRoles } from './links-cases.mjs';

let clone;
before(async () => { clone = await makeCommercialClone(); });
after(() => clone?.close());

for (const [title, scenario] of [
  ['le métré lié à deux devis est confirmé séparément et reste privé', independentDrafts],
  ['les clés survivent à la permutation et la copie se fait sans provenance', identicalLines],
  ['les trois éditeurs peuvent délier après confirmation et Lecture ne peut que lire', unlinkRoles],
  ['le serveur vérifie la source, le prix, les unités, les droits et les versions', sourceAndTerms],
  ['quatre points de panne annulent intégralement le report et le reçu', atomicFailures]
]) {
  test(title, async () => {
    const fault = faultControls();
    const t = lab(clone, { checkpoint: fault.checkpoint });
    try { await scenario(t, fault); } finally { t.close(); }
  });
}
