import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { decodePlan, planResults, verticalInstallation as installation } from '../src/vertical-model.mjs';
import { openSyncStore, syncVisit as visitId } from '../src/sync-store.mjs';
import { offlineApi } from '../src/offline-api.mjs';
import { lab, makeCommercialClone, sampleDraft, sampleLine } from './links-fixture.mjs';
import { loadClone, makeSigned } from './restore-fixture.mjs';

export async function makeVerticalLab(directory, secure = false) {
  const clone = await makeCommercialClone(directory);
  const store = openSyncStore(join(directory, 'visite.sqlite'), { installation, validatePlan: decodePlan });
  const latest = () => store.getRoom('P2');
  let expectedVersion, currentSession = () => false;
  function verifyVersion() {
    if (!currentSession()) throw Object.assign(Error('SESSION'), { status: 401 });
    if (latest().version !== expectedVersion) throw Object.assign(Error('SOURCE_CHANGED'), { status: 409 });
  }
  const fixture = lab(clone, { filename: join(directory, 'commercial.sqlite'), carryRevisionBindings: true,
    checkpoint: stage => { if (stage === 'after receipt') verifyVersion(); } });
  const { p, w, admin, surveyId, roomId, calcId, meter, apply } = fixture;
  const { portal } = await loadClone(clone, 'src/portal.js');
  const publicPortal = portal(w);
  const quotes = new Map();
  let projected, signed, queue = Promise.resolve();
  const fail = (status, code) => ({ status, body: { code } });
  const ok = body => ({ status: 200, body });
  const serial = work => {
    const operation = queue.then(work);
    queue = operation.catch(() => {});
    return operation;
  };

  async function source() {
    const current = latest();
    if (!current.plan) return null;
    if (!currentSession()) throw Object.assign(Error('SESSION'), { status: 401 });
    if (projected?.visitVersion !== current.version) {
      const room = decodePlan('P2', current.plan);
      const { net, expression, snapshot } = await planResults('P2', room);
      const prior = w.get('SELECT version FROM rooms WHERE id=?', roomId)?.version ?? 0;
      const link = await p.saveSource({ surveyId, roomId, calcId, baseVersion: prior, expression,
        data: { ...snapshot, roomId } });
      projected = { link, displayed: net.displayed, visitVersion: current.version };
    }
    expectedVersion = projected.visitVersion;
    verifyVersion();
    return projected;
  }

  function displayState(currentSource) {
    return { signed: Boolean(signed), quantity: currentSource?.displayed ?? null,
      quotes: ['A', 'B'].map(name => {
        const linked = quotes.get(name);
        if (!linked) return { name };
        const d = w.findDoc(linked.id);
        const binding = p.compare(admin, d.id, d.version);
        return { name, version: d.version, quantity: d.lines[0].quantity, total: d.total,
          status: d.status, source: binding.links[0]?.status ?? 'detached' };
      }) };
  }

  async function newDraft(name, current) {
    const key = randomUUID();
    const draft = { ...sampleDraft([sampleLine()]), title: name };
    const result = await p.save(admin, { draft,
      meter: meter([apply(current.link, key)], { surveyId, confirmSurvey: true }) });
    return { id: result.id, key, result };
  }

  async function updateQuote(input) {
    if (!['A', 'B'].includes(input?.quote) || input.confirm !== true ||
        !['report', 'validate', 'detach'].includes(input.action)) return fail(422, 'CONFIRM_REQUIRED');
    const current = await source();
    if (!current || input.visitVersion !== current.visitVersion) return fail(409, 'SOURCE_CHANGED');
    const prior = quotes.get(input.quote);
    if (!prior && input.action === 'report') {
      const next = await newDraft('Devis ' + input.quote, current);
      quotes.set(input.quote, next);
      if (!signed) {
        const witness = await newDraft('Devis témoin', current);
        verifyVersion();
        signed = makeSigned(w, publicPortal, witness.result,
          () => p.validate(admin, witness.id, witness.result.version));
      }
    } else {
      if (!prior) return fail(404, 'DOCUMENT');
      const draft = w.findDoc(prior.id);
      if (draft.version !== input.documentVersion) return fail(409, 'DOCUMENT_VERSION');
      verifyVersion();
      if (input.action === 'validate') p.validate(admin, draft.id, draft.version);
      else {
        const links = p.compare(admin, draft.id, draft.version).links;
        if (!links.length && input.action === 'detach') return fail(409, 'LINK_MISSING');
        const action = input.action === 'detach' ? { action: 'detach', lineKey: prior.key, ordinal: 0, confirm: true }
          : apply(current.link, prior.key, 0, links.length ? undefined : 0);
        await p.save(admin, { draft, meter: meter([action], { surveyId }) });
      }
    }
    return ok({ ...displayState(current), visitVersion: current.visitVersion });
  }

  const api = offlineApi({ store, secure, installation, planBytes: 140000, extra: (route, method, input, current) => serial(async () => {
    if (!current()) return fail(401, 'SESSION');
    currentSession = current;
    try {
      if (route === 'devis' && method === 'POST') return await updateQuote(input);
      if (route === 'bilan' && method === 'GET') {
        const counts = (db, names) => Object.fromEntries(names.map(name =>
          [name, db.prepare('SELECT count(*) AS n FROM ' + name).get().n]));
        const valid = [store.db, fixture.db].every(db => db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
          db.prepare('PRAGMA foreign_key_check').all().length === 0);
        return ok({ visit: counts(store.db, ['plans', 'history', 'receipts', 'events']),
          commercial: counts(fixture.db, ['documents', 'revisions', 'signatures', 'measure_links', 'meter_requests']),
          integrity: valid });
      }
      if (route === 'devis' && method === 'GET') {
        const current = await source();
        return ok({ ...displayState(current), visitVersion: current?.visitVersion });
      }
      return fail(404, 'route');
    } catch (error) {
      if (error.status) return fail(error.status, error.code || error.message);
      if (error.name === 'MeterError') return fail(422, error.code);
      throw error;
    } finally { currentSession = () => false; }
  }) });

  return { api, publicView: () => signed ? publicPortal.view(signed.token) : null,
    close() { fixture.close(); store.close(); clone.close(); } };
}
