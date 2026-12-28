import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { canonicalCommand, commandFingerprintInput } from './sync-contract.mjs';

export const syncInstallation = 'rivqo-poc-fiction';
export const syncVisit = 'visite-essai';
const prepared = ['P1', 'P2'];
const fail = (status, code, info = {}) => ({ status, body: { code, ...info } });

export function openSyncStore(filename = ':memory:', { installation = syncInstallation, validatePlan } = {}) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=1500;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, version INTEGER NOT NULL, mm INTEGER, calculation INTEGER
    ) STRICT;
    INSERT OR IGNORE INTO rooms VALUES ('P1',3,NULL,NULL),('P2',3,NULL,NULL),('P3',1,4200,NULL);
    CREATE TABLE IF NOT EXISTS history (
      room TEXT REFERENCES rooms(id), version INTEGER, mm INTEGER, calculation INTEGER,
      PRIMARY KEY(room, version)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS receipts (
      actor TEXT, request_id TEXT, hash TEXT NOT NULL, room TEXT NOT NULL REFERENCES rooms(id),
      version INTEGER NOT NULL, PRIMARY KEY(actor, request_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS events (
      actor TEXT, request_id TEXT, room TEXT NOT NULL, version INTEGER NOT NULL,
      PRIMARY KEY(actor, request_id), UNIQUE(room, version),
      FOREIGN KEY(actor, request_id) REFERENCES receipts(actor, request_id)
    ) STRICT;
  `);
  const room = db.prepare('SELECT id,version,mm,calculation FROM rooms WHERE id=?');
  if (validatePlan) db.exec(`CREATE TABLE IF NOT EXISTS plans (
    room TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    PRIMARY KEY (room, version), FOREIGN KEY (room, version) REFERENCES history(room, version)
  ) STRICT`);
  const planAt = validatePlan && db.prepare('SELECT snapshot FROM plans WHERE room=? AND version=?');
  const insertPlan = validatePlan && db.prepare('INSERT INTO plans VALUES (?,?,?)');
  const getRoom = id => {
    const current = room.get(id);
    if (!current || !planAt) return current;
    const plan = planAt.get(id, current.version)?.snapshot;
    return plan === undefined ? current : { ...current, plan };
  };
  const known = id => prepared.includes(id);
  const mutate = db.prepare('UPDATE rooms SET version=?, mm=?, calculation=? WHERE id=? AND version=?');
  const previous = db.prepare('SELECT request_id AS requestId, hash, room AS roomId, version FROM receipts WHERE actor=? AND request_id=?');
  const memo = db.prepare('INSERT INTO receipts VALUES (?,?,?,?,?)');
  const event = db.prepare('INSERT INTO events VALUES (?,?,?,?)');
  const history = db.prepare('INSERT INTO history VALUES (?,?,?,?)');

  function save(actor, input) {
    // L'API a vérifié l'identité et l'habilitation de visite avant d'appeler le magasin.
    if (!input || input.installation !== installation || input.visitId !== syncVisit || !known(input.roomId))
      return fail(403, 'ROOM_SCOPE');
    const command = canonicalCommand(input);
    if (!command || (command.changes.plan !== undefined && !validatePlan?.(command.roomId, command.changes.plan)))
      return fail(422, 'INVALID_COMMAND');
    const hash = createHash('sha256').update(commandFingerprintInput(command)).digest('hex');
    const { requestId, roomId, baseVersion, changes } = command;
    let transaction = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      transaction = true;
      const receipt = previous.get(actor, requestId);
      if (receipt) {
        db.exec('ROLLBACK');
        return receipt.hash === hash ? { status: 200, body: receipt } : fail(409, 'REQUEST_REUSED');
      }
      const current = getRoom(roomId);
      if (current.version !== baseVersion) {
        db.exec('ROLLBACK');
        return fail(409, 'ROOM_VERSION', { currentVersion: current.version });
      }
      const next = { ...current, ...changes, version: baseVersion + 1 };
      if (mutate.run(next.version, next.mm, next.calculation, roomId, baseVersion).changes !== 1)
        throw new Error('inconsistent version');
      history.run(roomId, next.version, next.mm, next.calculation);
      if (next.plan !== undefined) insertPlan.run(roomId, next.version, next.plan);
      memo.run(actor, requestId, hash, roomId, next.version);
      event.run(actor, requestId, roomId, next.version);
      db.exec('COMMIT');
      return { status: 200, body: { requestId, hash, roomId, version: next.version }, committed: true };
    } catch (error) {
      if (transaction) db.exec('ROLLBACK');
      if (error.errcode === 5 || error.errcode === 6) return fail(503, 'STORE_BUSY');
      throw error;
    }
  }

  return { save, getRoom, listPrepared: () => prepared.map(getRoom), close: () => db.close(), db };
}
