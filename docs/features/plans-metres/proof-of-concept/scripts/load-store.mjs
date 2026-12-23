import { isDistance } from '../src/units.mjs';
import { readLimit, sha256 } from './load-fixture.mjs';

export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export const fail = (status, code, info = {}) => ({ status, body: { code, ...info } });
export const ok = body => ({ status: 200, body });
const pageQuery = `SELECT r.id, r.version, rr.snapshot
  FROM rooms r JOIN room_revisions rr ON rr.room_id=r.id AND rr.room_version=r.version AND rr.survey_id=r.survey_id
  WHERE r.survey_id=? AND r.archived=0 AND r.id>? ORDER BY r.id LIMIT ?`;

function canonicalWrite(id, input) {
  if (!input || !uuid(id) || !uuid(input.visitId) || typeof input.requestId !== 'string' ||
      !/^[a-zA-Z0-9-]{1,80}$/.test(input.requestId) || !Number.isSafeInteger(input.baseVersion) || input.baseVersion < 1)
    return null;
  const { snapshot } = input;
  if (!snapshot || snapshot.roomId !== id || !isDistance(snapshot.ceilingMm) ||
      typeof snapshot.name !== 'string' || typeof snapshot.note !== 'string' ||
      !Array.isArray(snapshot.walls) || !Array.isArray(snapshot.openings) || !Array.isArray(snapshot.calculations) ||
      !snapshot.walls.every(wall => isDistance(wall?.mm))) return null;
  return JSON.stringify(snapshot);
}

export function loadStore(w) {
  const member = (actor, visit) => w.get('SELECT 1 FROM load_members WHERE actor_id=? AND survey_id=?', actor, visit);
  const current = (id, visit) => w.get('SELECT version FROM rooms WHERE id=? AND survey_id=? AND archived=0', id, visit);
  const read = (actor, visit, after) => {
    if (!uuid(visit) || (after !== '' && !uuid(after))) return fail(422, 'INVALID_CURSOR');
    if (!member(actor, visit)) return fail(403, 'VISIT_SCOPE');
    const rows = w.all(pageQuery, visit, after, readLimit);
    const rooms = rows.map(row => ({ id: row.id, version: row.version, snapshot: JSON.parse(row.snapshot) }));
    return ok({ rooms, next: rooms.at(-1)?.id ?? null });
  };
  const write = (actor, id, input) => {
    const snapshot = canonicalWrite(id, input);
    if (!snapshot) return fail(422, 'INVALID_COMMAND');
    const { requestId, visitId, baseVersion } = input;
    const fingerprint = sha256(JSON.stringify([id, visitId, baseVersion, snapshot]));
    if (!member(actor.id, visitId)) return fail(403, 'VISIT_SCOPE');
    if (!['Administrateur', 'Bureau', 'Terrain'].includes(actor.role)) return fail(403, 'WRITE_ROLE');
    try {
      return w.atomic(() => {
        if (!member(actor.id, visitId)) return fail(403, 'VISIT_SCOPE');
        const row = current(id, visitId);
        if (!row) return fail(404, 'ROOM_SCOPE');
        const previous = w.get('SELECT fingerprint, version FROM load_receipts WHERE actor_id=? AND request_id=?', actor.id, requestId);
        if (previous) return previous.fingerprint === fingerprint ? ok({ requestId, version: previous.version }) : fail(409, 'REQUEST_REUSED');
        if (row.version !== baseVersion) return fail(409, 'ROOM_VERSION', { currentVersion: row.version });
        const version = baseVersion + 1;
        const result = w.run('UPDATE rooms SET version=? WHERE id=? AND survey_id=? AND version=?', version, id, visitId, baseVersion);
        if (result.changes !== 1) throw Error('Version de pièce incohérente.');
        w.run('INSERT INTO room_revisions VALUES(?,?,?,?)', id, version, visitId, snapshot);
        w.run('INSERT INTO load_receipts VALUES(?,?,?,?,?)', actor.id, requestId, fingerprint, id, version);
        w.run('INSERT INTO load_events VALUES(?,?,?,?)', actor.id, requestId, id, version);
        return ok({ requestId, version });
      });
    } catch (error) {
      // SQLite peut renvoyer les codes étendus de BUSY ou LOCKED.
      if ([5, 6].includes(error.errcode & 255)) return fail(503, 'STORE_BUSY');
      throw error;
    }
  };
  return {
    read, write,
    plan: visit => w.all('EXPLAIN QUERY PLAN ' + pageQuery, visit, '', readLimit).map(row => row.detail)
  };
}
