import { createHash } from 'node:crypto';
import { evaluate, confirmResult, prepareQuoteLine } from './quantities.mjs';
import { MeterError } from './units.mjs';

export function reject(code, status = 409) {
  throw Object.assign(new Error(code), { code, status });
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

const commercialFields = ['serviceId', 'unit', 'price', 'tax', 'tier'];
const sameTerms = (a, b) => a && b && commercialFields.every(key => a[key] === b[key]);
const sameLine = (a, b) => sameTerms(a, b) && a.quantity === b.quantity;
const ordinal = (i, lines) => Number.isInteger(i) && i >= 0 && i < lines.length;
const writers = new Set(['Administrateur', 'Bureau', 'Terrain']);
const exactBasis = basis => {
  if (basis !== 'exact') reject('ESTIMATION_POLICY', 422);
};

export function linksProbe(w, { document, uuid, fixedTier, carryRevisionBindings = false, checkpoint = () => {} }) {
  const { get, all, run, atomic, findDoc } = w;

  function actor(id, allowed) {
    if (!Number.isSafeInteger(id)) reject('SESSION', 401);
    const member = get('SELECT name,role FROM users WHERE id=? AND active=1', id);
    if (!member) reject('SESSION', 401);
    if (allowed && !allowed.has(member.role)) reject('ROLE', 403);
    return member;
  }

  function currentDocument(id, version) {
    const row = get('SELECT version,status FROM documents WHERE id=?', uuid(id));
    if ((row?.version ?? 0) !== version) reject('DOCUMENT_VERSION');
    if (row && row.status !== 'Brouillon') reject('DOCUMENT_FROZEN');
    return row && findDoc(id);
  }

  function attachment(id, version) {
    const binding = get('SELECT survey_id AS surveyId FROM survey_documents WHERE document_id=? AND version=?', id, version);
    const links = all(`SELECT ordinal,line_key AS lineKey,room_id AS roomId,room_version AS roomVersion,
        calc_id AS calcId,source_hash AS sourceHash,quantity,unit
      FROM measure_links WHERE document_id=? AND version=? ORDER BY ordinal`, id, version);
    return { surveyId: binding?.surveyId ?? null, links };
  }

  function latestSource(id) {
    return get(`SELECT rr.snapshot, r.version, r.survey_id AS surveyId, r.archived
      FROM rooms r JOIN room_revisions rr ON rr.room_id=r.id AND rr.room_version=r.version WHERE r.id=?`, id);
  }

  function sourceResult(row, calcId) {
    if (!row) return null;
    const source = JSON.parse(row.snapshot);
    return source.calcId === calcId ? source : null;
  }

  async function checkedQuantity(line, expression, snapshot, confirmed) {
    try {
      return (await prepareQuoteLine(line, expression, snapshot, confirmed)).quantity;
    } catch (error) {
      if (!(error instanceof MeterError)) throw error;
      if (error.code === 'result-changed') reject('SOURCE_CHANGED');
      reject(error.code === 'quote-unit' ? 'UNIT' : 'QUANTITY', 422);
    }
  }

  async function sourcePlan(action, surveyId, lines) {
    if (!ordinal(action.ordinal, lines)) reject('LINE_ORDINAL', 422);
    const key = uuid(action.source?.roomId);
    const row = latestSource(key);
    if (row?.surveyId !== surveyId) reject('SOURCE_VISIT', 422);
    if (row.archived || row.version !== action.source.roomVersion) reject('SOURCE_CHANGED');
    const source = sourceResult(row, action.source.calcId);
    if (!source || source.confirmed.sourceHash !== action.source.sourceHash || action.confirm !== true)
      reject('SOURCE_CHANGED');
    exactBasis(source.basis);
    const quantity = await checkedQuantity(lines[action.ordinal], source.expression, source.data, source.confirmed);
    return { key, row, quantity };
  }

  function checkSource(plan) {
    const current = latestSource(plan.key);
    if (!current || current.archived || current.version !== plan.row.version ||
        current.snapshot !== plan.row.snapshot || current.surveyId !== plan.row.surveyId) reject('SOURCE_CHANGED');
  }

  function persistBinding(id, version, surveyId, links, savedLines) {
    if (!surveyId) return;
    run('INSERT INTO survey_documents VALUES(?,?,?)', id, version, surveyId);
    for (const link of links) {
      const row = savedLines[link.ordinal];
      if (!row || row.quantity !== link.quantity || row.unit !== link.unit) reject('LINK_LINE');
      run('INSERT INTO measure_links VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, version, surveyId,
        link.ordinal, link.lineKey, link.roomId, link.roomVersion, link.calcId,
        link.sourceHash, link.quantity, link.unit);
    }
  }

  function enforcePrices(member, lines, prior) {
    // Mêmes droits que la route commerciale du socle, comparés sous transaction.
    if (member.role === 'Administrateur') return;
    const catalog = new Map(w.list('services').map(service => [service.id, service]));
    for (const line of lines) {
      const service = catalog.get(line.serviceId);
      const single = fixedTier(service);
      if ((single === undefined || line.tier === single) && service?.prices?.[line.tier] === line.price) continue;
      if (prior?.lines.some(old => old.serviceId === line.serviceId && old.tier === line.tier && old.price === line.price)) continue;
      reject('PRICE_ROLE', 403);
    }
  }

  function planBinding(meter, prior) {
    if (!meter) {
      if (prior.surveyId) reject('LINK_MAP_REQUIRED');
      return { surveyId: null, actions: [] };
    }
    const actions = meter.links;
    if (!Array.isArray(actions) || actions.length > 300) reject('LINK_MAP', 422);
    if (meter.action === 'unlinkSurvey') {
      if (!prior.surveyId || prior.surveyId !== meter.surveyId || meter.confirm !== true || actions.length)
        reject('UNLINK_CONFIRM');
      return { surveyId: null, actions: [], unlink: true };
    }
    if (meter.action !== undefined) reject('ACTION', 422);
    const surveyId = meter.surveyId ?? prior.surveyId;
    if (!surveyId || (prior.surveyId && prior.surveyId !== surveyId)) reject('SURVEY', 422);
    if (!prior.surveyId && meter.confirmSurvey !== true) reject('SURVEY_CONFIRM');
    if (!get('SELECT id FROM surveys WHERE id=?', uuid(surveyId))) reject('SURVEY', 404);
    return { surveyId, actions };
  }

  function mapLines({ actions, previous, prior, lines, plans }) {
    const active = new Map(prior.links.map(link => [link.lineKey, link]));
    const retained = new Set(), targets = new Set(), sources = new Set();
    const nextLinks = [];
    for (const action of actions) {
      if (!action || typeof action !== 'object') reject('ACTION', 422);
      const key = uuid(action.lineKey), old = active.get(key);
      if (retained.has(key)) reject('DUPLICATE_LINE_KEY', 422);
      retained.add(key);
      if (action.action === 'remove') {
        if (!old || action.ordinal !== undefined) reject('REMOVE_LINE', 422);
        if (sources.has(old.ordinal)) reject('DUPLICATE_PREVIOUS_LINE', 422);
        sources.add(old.ordinal);
        continue;
      }
      if (!ordinal(action.ordinal, lines) || targets.has(action.ordinal)) reject('LINE_ORDINAL', 422);
      targets.add(action.ordinal);
      const line = lines[action.ordinal];
      if (action.action === 'keep' || action.action === 'detach') {
        if (!old || !sameLine(previous?.lines[old.ordinal], line)) reject('LINK_LINE');
        if (sources.has(old.ordinal)) reject('DUPLICATE_PREVIOUS_LINE', 422);
        sources.add(old.ordinal);
        if (action.action === 'keep') nextLinks.push({ ...old, ordinal: action.ordinal });
        else if (action.confirm !== true) reject('DETACH_CONFIRM');
        continue;
      }
      if (action.action !== 'apply') reject('ACTION', 422);
      const previousOrdinal = old?.ordinal ?? action.previousOrdinal;
      if (previous && previousOrdinal === undefined && action.newLine !== true) reject('PREVIOUS_LINE', 422);
      if (previousOrdinal !== undefined) {
        if (!previous || !ordinal(previousOrdinal, previous.lines) ||
            (!old && prior.links.some(link => link.ordinal === previousOrdinal)) ||
            sources.has(previousOrdinal)) reject('PREVIOUS_LINE', 422);
        sources.add(previousOrdinal);
        if (!sameTerms(previous.lines[previousOrdinal], line)) reject('LINE_TERMS', 422);
      }
      const plan = plans.get(key);
      checkSource(plan);
      lines[action.ordinal] = { ...line, quantity: plan.quantity };
      const { roomId, roomVersion, calcId, sourceHash } = action.source;
      nextLinks.push({ ordinal: action.ordinal, lineKey: key, roomId, roomVersion, calcId, sourceHash,
        quantity: plan.quantity, unit: line.unit });
    }
    if (prior.links.some(link => !retained.has(link.lineKey))) reject('LINK_MAP_REQUIRED');
    return nextLinks;
  }

  function existingReceipt(actorId, meter, requestHash) {
    if (!meter) return null;
    const receipt = get('SELECT hash,response FROM meter_requests WHERE actor_id=? AND request_id=?',
      actorId, uuid(meter.requestId));
    if (!receipt) return null;
    if (receipt.hash !== requestHash) reject('REQUEST_REUSED');
    return JSON.parse(receipt.response);
  }

  async function save(actorId, input) {
    const { draft, meter } = structuredClone(input);
    actor(actorId, writers);
    uuid(draft.id);
    if (!Number.isSafeInteger(draft.version) || draft.version < 0) reject('DOCUMENT_VERSION', 422);
    const requestHash = meter && createHash('sha256').update(JSON.stringify(canonical(['documents', draft, meter]))).digest('hex');
    const receipt = existingReceipt(actorId, meter, requestHash);
    if (receipt) return receipt;
    const prior = attachment(draft.id, draft.version);
    const binding = planBinding(meter, prior);
    const lines = document(draft).lines;
    const plans = new Map();
    for (const action of binding.actions) {
      if (action?.action !== 'apply') continue;
      plans.set(uuid(action.lineKey), await sourcePlan(action, binding.surveyId, lines));
    }
    return atomic(() => {
      const member = actor(actorId, writers);
      const replay = existingReceipt(actorId, meter, requestHash);
      if (replay) return replay;
      const previous = currentDocument(draft.id, draft.version);
      const nextLinks = binding.unlink ? [] : mapLines({ ...binding, previous, prior, lines, plans });
      if (binding.unlink && (!previous || JSON.stringify(document(previous).lines) !== JSON.stringify(lines)))
        reject('UNLINK_LINES');
      enforcePrices(member, lines, previous);
      const saved = w.save(binding.unlink ? previous : { ...draft, lines }, member.name);
      persistBinding(saved.id, saved.version, binding.surveyId, nextLinks, saved.lines);
      if (binding.unlink) w.event(member.name, 'Rattachement métré retiré', saved.id);
      if (nextLinks.length) checkpoint('after link');
      if (meter) {
        run('INSERT INTO meter_requests VALUES (?,?,?,?,?,?)',
          actorId, meter.requestId, requestHash, saved.id, saved.version, JSON.stringify(saved));
        checkpoint('after receipt');
      }
      return saved;
    });
  }

  function compare(actorId, id, version) {
    return atomic(() => {
      actor(actorId);
      if (!get('SELECT 1 FROM revisions WHERE document_id=? AND version=?', uuid(id), version))
        reject('DOCUMENT_VERSION', 404);
      const binding = attachment(id, version);
      return { ...binding, links: binding.links.map(link => {
        const row = latestSource(link.roomId);
        if (row?.archived) return { ...link, status: 'archived' };
        const source = sourceResult(row, link.calcId);
        if (!source?.confirmed) return { ...link, status: 'unavailable' };
        return { ...link, status: source.confirmed.sourceHash === link.sourceHash ? 'current' : 'changed',
          currentQuantity: source.quantity };
      }) };
    });
  }

  function validate(actorId, id, version) {
    return atomic(() => {
      const member = actor(actorId, new Set(['Administrateur']));
      currentDocument(id, version);
      const binding = compare(actorId, id, version);
      if (binding.links.some(link => link.status !== 'current')) reject('SOURCE_CHANGED');
      const saved = w.status(id, 'Validé', version, member.name);
      if (!carryRevisionBindings) persistBinding(id, saved.version, binding.surveyId, binding.links, saved.lines);
      return saved;
    });
  }

  async function saveSource({ surveyId, roomId, baseVersion, calcId, expression, data, basis = 'exact' }) {
    [surveyId, roomId, calcId].forEach(uuid);
    exactBasis(basis);
    if (data.roomId !== roomId) reject('SOURCE_ROOM', 422);
    const view = await evaluate(expression, data);
    const confirmed = await confirmResult(expression, data, { sourceHash: view.sourceHash });
    const quantity = await checkedQuantity({ unit: confirmed.unit }, expression, data, confirmed);
    const snapshot = JSON.stringify({ calcId, expression, data, basis, confirmed, quantity });
    return atomic(() => {
      const prior = get('SELECT version,survey_id,archived FROM rooms WHERE id=?', roomId);
      if ((prior?.version ?? 0) !== baseVersion || prior?.archived || (prior && prior.survey_id !== surveyId))
        reject('SOURCE_CHANGED');
      const version = baseVersion + 1;
      run('INSERT INTO rooms VALUES(?,?,?,0) ON CONFLICT(id) DO UPDATE SET version=excluded.version',
        roomId, surveyId, version);
      run('INSERT INTO room_revisions VALUES(?,?,?,?)', roomId, version, surveyId, snapshot);
      return { roomId, roomVersion: version, calcId, sourceHash: confirmed.sourceHash };
    });
  }

  function archiveSource(roomId, baseVersion, archive) {
    return atomic(() => {
      const source = latestSource(uuid(roomId));
      if (!source || source.version !== baseVersion || source.archived === Number(archive)) reject('SOURCE_CHANGED');
      const version = baseVersion + 1;
      run('UPDATE rooms SET version=?,archived=? WHERE id=?', version, Number(archive), roomId);
      run('INSERT INTO room_revisions VALUES(?,?,?,?)', roomId, version, source.surveyId, source.snapshot);
      return version;
    });
  }

  return { save, compare, validate, saveSource, archiveSource };
}
