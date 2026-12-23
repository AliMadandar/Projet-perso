import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = file => readFileSync(new URL('../' + file, import.meta.url));
export const sha256 = value => createHash('sha256').update(value).digest('hex');
const bytes = read('datasets/DS-12.json');
export const fixtureHash = sha256(bytes);
assert.equal(fixtureHash, JSON.parse(read('evidence/EXP-001/hashes.json'))['datasets/DS-12.json']);
const cases = JSON.parse(bytes).cases;
export const load = cases.find(row => row.id === 'P-load');
export const stress = { ...load, ...cases.find(row => row.id === 'P-stress'), repetitions: 1 };
export const maxBody = 512 * 1024;
export const canary = 'EXP013_SOURCE_INTERNE_FICTIVE_E6C5';
export const password = 'exp013-fixture-local';
export const readLimit = 5;
export const busyTimeoutMs = 100;
export const loginFor = index => 'load-' + index;
const id = (kind, index) => kind + '0000000-1000-4000-8000-' + index.toString(16).padStart(12, '0');
export const visitId = visit => id('1', visit);
export const roomId = (visit, room) => id('2', visit * 100 + room);
export const versionFor = room => [10, 100][room - (load.rooms_per_visit - 2)] ?? 1;

export function shuffle(items, seed) {
  const values = [...items];
  for (let i = values.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

export function snapshot(visit, room, version, large = false) {
  const walls = Array.from({ length: load.walls_per_room }, (_, i) => ({
    id: 'm' + i, mm: 2500 + (load.seed + visit * 113 + room * 17 + version * 19 + i * 41) % 4500
  }));
  const openings = Array.from({ length: load.openings_per_room }, (_, i) => ({
    id: 'o' + i, wallId: walls[i].id, kind: i % 2 ? 'door' : 'window',
    widthMm: 800, heightMm: i % 2 ? 2000 : 1250, offsetMm: 350
  }));
  const calculations = Array.from({ length: load.calculations_per_room }, (_, i) => ({
    id: 'c' + i, label: 'Surface du mur ' + (i + 1),
    expression: { op: 'mul', left: { op: 'wall', id: walls[i].id },
      right: { op: 'literal', value: 2500, unit: 'mm' } }
  }));
  return {
    roomId: roomId(visit, room), name: 'Pièce fictive ' + (room + 1), ceilingMm: 2500, walls, openings, calculations,
    note: large ? canary + 'x'.repeat(400 * 1024) : canary
  };
}

export function configure(db) {
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    PRAGMA wal_autocheckpoint=0; PRAGMA busy_timeout=${busyTimeoutMs};`);
}

export async function buildCorpus(clone, filename, config, { large = false } = {}) {
  const store = clone.openStore(filename);
  const { db } = store;
  try {
    configure(db);
    db.exec(read('experiments/EXP-008-009.sql').toString('utf8'));
    db.exec(`
      CREATE TABLE load_members (
        actor_id INTEGER REFERENCES users(id), survey_id TEXT REFERENCES surveys(id),
        PRIMARY KEY(actor_id, survey_id)
      ) STRICT;
      CREATE TABLE load_receipts (
        actor_id INTEGER REFERENCES users(id), request_id TEXT, fingerprint TEXT NOT NULL,
        room_id TEXT NOT NULL, version INTEGER NOT NULL,
        PRIMARY KEY (actor_id, request_id),
        FOREIGN KEY (room_id, version) REFERENCES room_revisions(room_id, room_version)
      ) STRICT;
      CREATE TABLE load_events (
        actor_id INTEGER, request_id TEXT, room_id TEXT NOT NULL, version INTEGER NOT NULL,
        PRIMARY KEY(actor_id, request_id), UNIQUE(room_id, version),
        FOREIGN KEY(actor_id, request_id) REFERENCES load_receipts(actor_id, request_id),
        FOREIGN KEY(room_id, version) REFERENCES room_revisions(room_id, room_version)
      ) STRICT;
      INSERT INTO settings VALUES(1,'{"name":"Atelier fictif EXP-013"}',1);
      INSERT INTO users(name,login,hash,role,active) VALUES('Initialisation','init','disabled','Lecture',0);
    `);
    const w = clone.workspace(db);
    const { auth } = await import(pathToFileURL(join(clone.path, 'src/auth.js')).href);
    const accounts = await auth(w);
    for (let i = 0; i <= config.writers; i++) {
      const role = i === config.writers ? 'Lecture' : 'Terrain';
      await accounts.add({ name: 'Compte fictif ' + i, login: loginFor(i), password, role }, 'EXP-013');
    }
    const users = w.all("SELECT id,role FROM users WHERE login <> 'init' ORDER BY id");
    const insertVisit = db.prepare('INSERT INTO surveys VALUES(?,?)');
    const insertRoom = db.prepare('INSERT INTO rooms VALUES(?,?,?,0)');
    const insertRevision = db.prepare('INSERT INTO room_revisions VALUES(?,?,?,?)');
    const insertMembership = db.prepare('INSERT INTO load_members VALUES(?,?)');
    let revisions = 0, snapshotBytes = 0, largestSnapshotBytes = 0;
    w.atomic(() => {
      for (let visit = 0; visit < config.visits; visit++) {
        const survey = visitId(visit);
        insertVisit.run(survey, 'Visite fictive ' + (visit + 1));
        for (const { id, role } of users) {
          if (role === 'Terrain' || visit === 0) insertMembership.run(id, survey);
        }
        for (let room = 0; room < config.rooms_per_visit; room++) {
          const key = roomId(visit, room), last = versionFor(room);
          insertRoom.run(key, survey, last);
          for (let version = 1; version <= last; version++) {
            const value = JSON.stringify(snapshot(visit, room, version, large && visit === 0 && room === 0));
            const length = Buffer.byteLength(value);
            insertRevision.run(key, version, survey, value);
            revisions++;
            snapshotBytes += length;
            largestSnapshotBytes = Math.max(largestSnapshotBytes, length);
          }
        }
      }
    });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return { visits: config.visits, rooms: config.visits * config.rooms_per_visit, revisions, snapshotBytes, largestSnapshotBytes };
  } finally {
    store.close();
  }
}
