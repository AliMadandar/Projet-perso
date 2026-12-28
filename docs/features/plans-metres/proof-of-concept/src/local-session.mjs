import { isSyncValue } from './sync-contract.mjs';

// IndexedDB expérimental. Les identités proviennent de la session en mémoire.
export const localDatabase = 'rivqo-poc-offline-v1';
const publicRoom = ({ id, version, mm, calculation, plan }) => ({ id, version, mm, calculation, ...(plan !== undefined && { plan }) });
const leaseMs = 15000;
export const retryDelaysMs = Object.freeze([2000, 5000, 15000, 30000, 60000]);
export const localError = code => Object.assign(new Error(code), { code });

function openDatabase() {
  const request = indexedDB.open(localDatabase, 2);
  return new Promise((resolve, reject) => {
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion === 0) {
        db.createObjectStore('rooms', { keyPath: ['owner', 'installation', 'visitId', 'id'] })
          .createIndex('byVisit', ['owner', 'installation', 'visitId']);
        db.createObjectStore('journal', { keyPath: ['owner', 'installation', 'visitId', 'requestId'] })
          .createIndex('byVisit', ['owner', 'installation', 'visitId']);
      }
      db.createObjectStore('leases', { keyPath: ['owner', 'installation', 'visitId'] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function inspectStorage(storage = navigator.storage) {
  let persisted = false, usage = null, quota = null;
  try {
    persisted = Boolean(await storage?.persisted?.());
    if (!persisted) persisted = Boolean(await storage?.persist?.());
  } catch {
    // Certaines politiques de navigateur refusent la demande de persistance.
  }
  try {
    ({ usage = null, quota = null } = await storage?.estimate?.() ?? {});
  } catch {
    // Sans estimation, l'interface garde le message de prudence.
  }
  return { persisted, usage, quota };
}

export async function openLocalVisit({ owner, installation, visitId }) {
  if (![owner, installation, visitId].every(value => typeof value === 'string' && value.length))
    throw localError('session');
  const db = await openDatabase();
  const scope = [owner, installation, visitId];
  const scoped = { owner, installation, visitId };
  const writes = new Set();
  let active = true;
  db.onversionchange = close;

  function assertActive() {
    if (!active) throw localError('session');
  }

  function close() {
    active = false;
    for (const tx of writes) {
      try { tx.abort(); } catch { /* La transaction a déjà atteint un état terminal. */ }
    }
    db.close();
  }

  function write(stores, operation) {
    assertActive();
    let tx;
    try {
      tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      tx = db.transaction(stores, 'readwrite');
    }
    writes.add(tx);
    return new Promise((resolve, reject) => {
      let result, failure;
      const fail = error => {
        failure = error;
        tx.abort();
      };
      tx.oncomplete = () => {
        writes.delete(tx);
        if (active) resolve(result);
        else reject(localError('session'));
      };
      tx.onabort = () => {
        writes.delete(tx);
        reject(failure ?? tx.error ?? localError('aborted'));
      };
      try {
        operation(tx, value => { result = value; }, fail);
      } catch (error) {
        fail(error);
      }
    });
  }

  async function snapshot() {
    assertActive();
    const tx = db.transaction(['rooms', 'journal'], 'readonly');
    const key = IDBKeyRange.only(scope);
    const [rooms, journalCount] = await Promise.all([
      read(tx.objectStore('rooms').index('byVisit').getAll(key)),
      read(tx.objectStore('journal').index('byVisit').count(key))
    ]);
    assertActive();
    return { rooms: rooms.map(publicRoom), journalCount,
      blocked: rooms.filter(room => room.blocked).map(room => ({ roomId: room.id, ...room.blocked })) };
  }

  function prepare(rooms) {
    if (!Array.isArray(rooms) || !rooms.length ||
        rooms.some(room => !room?.id || !Number.isInteger(room.version) || room.version < 1 ||
          (room.mm !== null && !isSyncValue('mm', room.mm)) ||
          (room.plan !== undefined && !isSyncValue('plan', room.plan)))) throw localError('fixture');
    return write(['rooms'], (tx, _, fail) => {
      const store = tx.objectStore('rooms');
      for (const room of rooms) {
        const get = store.get([...scope, room.id]);
        get.onsuccess = () => {
          try {
            // Le préchargement ne remplace jamais un brouillon local.
            if (!get.result) store.add({ ...scoped, ...publicRoom(room), localRevision: 0 });
          } catch (error) {
            fail(error);
          }
        };
      }
    });
  }

  function save(roomId, field, value) {
    if (!isSyncValue(field, value)) throw localError('invalid-value');
    return write(['rooms', 'journal'], (tx, done, fail) => {
      const store = tx.objectStore('rooms');
      const get = store.get([...scope, roomId]);
      get.onsuccess = () => {
        try {
          if (!get.result) throw localError('not-prepared');
          const state = { ...get.result, [field]: value, localRevision: get.result.localRevision + 1 };
          store.put(state);
          const journal = tx.objectStore('journal');
          const count = journal.index('byVisit').count(IDBKeyRange.only(scope));
          count.onsuccess = () => done({ room: publicRoom(state), journalCount: count.result + 1 });
          journal.add({
            ...scoped, requestId: crypto.randomUUID(), roomId,
            baseVersion: state.version, localRevision: state.localRevision,
            field, value, createdAt: new Date().toISOString()
          });
        } catch (error) {
          fail(error);
        }
      };
    });
  }

  function watch(request, fail, action) {
    request.onsuccess = () => {
      try { action(request.result); } catch (error) { fail(error); }
    };
  }

  function scopedItems(tx, name) {
    return tx.objectStore(name).index('byVisit').getAll(IDBKeyRange.only(scope));
  }

  function acquireLease() {
    return write(['leases'], (tx, done, fail) => {
      const leases = tx.objectStore('leases');
      watch(leases.get(scope), fail, occupied => {
        if (occupied?.expiresAt > Date.now()) {
          done({ retryAt: occupied.expiresAt });
          return;
        }
        const token = crypto.randomUUID();
        leases.put({ ...scoped, token, expiresAt: Date.now() + leaseMs });
        done({ token });
      });
    });
  }

  function releaseLease(token) {
    return write(['leases'], (tx, _, fail) => {
      const leases = tx.objectStore('leases');
      watch(leases.get(scope), fail, lease => {
        if (lease?.token === token) leases.delete(scope);
      });
    });
  }

  function queueWrite(token, operation) {
    return write(['leases', 'rooms', 'journal'], (tx, done, fail) => {
      const leases = tx.objectStore('leases');
      watch(leases.get(scope), fail, lease => {
        if (!lease || lease.token !== token || lease.expiresAt <= Date.now()) throw localError('lease-lost');
        leases.put({ ...lease, expiresAt: Date.now() + leaseMs });
        operation(tx, done, fail);
      });
    });
  }

  function nextCommand(token) {
    return queueWrite(token, (tx, done, fail) => {
      watch(scopedItems(tx, 'rooms'), fail, rooms => {
        watch(scopedItems(tx, 'journal'), fail, rows => {
          let retryAt;
          for (const room of rooms) {
            if (room.blocked) continue;
            if (room.dispatch) {
              if (room.dispatch.retryAt <= Date.now()) {
                done({ command: room.dispatch.command });
                return;
              }
              retryAt = Math.min(retryAt ?? Infinity, room.dispatch.retryAt);
              continue;
            }
            const edits = rows.filter(row => row.roomId === room.id).sort((a, b) => a.localRevision - b.localRevision);
            if (!edits.length) continue;
            const changes = Object.fromEntries(edits.map(row => [row.field, row.value]));
            const command = {
              requestId: crypto.randomUUID(), installation, visitId, roomId: room.id,
              baseVersion: room.version, changes
            };
            const dispatch = { command, through: edits.at(-1).localRevision, attempts: 0, retryAt: 0 };
            // La commande est persistée avant le premier envoi. Un rejeu reprend les mêmes octets.
            tx.objectStore('rooms').put({ ...room, dispatch });
            done({ command });
            return;
          }
          done({ retryAt });
        });
      });
    });
  }

  function settle(token, command, action) {
    return queueWrite(token, (tx, done, fail) => {
      const store = tx.objectStore('rooms');
      watch(store.get([...scope, command.roomId]), fail, room => {
        if (room?.dispatch?.command.requestId !== command.requestId) throw localError('dispatch-changed');
        action(tx, store, room, done, fail);
      });
    });
  }

  function acknowledge(token, command, receipt) {
    if (receipt?.requestId !== command.requestId || receipt.roomId !== command.roomId ||
        receipt.version !== command.baseVersion + 1 || !/^[a-f0-9]{64}$/.test(receipt.hash))
      throw localError('receipt');
    return settle(token, command, (tx, store, room, done, fail) => {
      watch(scopedItems(tx, 'journal'), fail, rows => {
        const journal = tx.objectStore('journal');
        for (const row of rows) {
          if (row.roomId === room.id && row.localRevision <= room.dispatch.through) {
            journal.delete([...scope, row.requestId]);
          }
        }
        // Un accusé ancien met à jour la version distante, jamais la saisie plus récente.
        const { dispatch, blocked, ...state } = room;
        store.put({ ...state, version: receipt.version });
        done(receipt.version);
      });
    });
  }

  function suspend(token, command, issue) {
    return settle(token, command, (_tx, store, room) => store.put({ ...room, blocked: issue }));
  }

  function defer(token, command) {
    return settle(token, command, (_tx, store, room, done) => {
      const attempts = room.dispatch.attempts + 1;
      const delay = retryDelaysMs[attempts - 1];
      if (delay === undefined) {
        store.put({ ...room, blocked: { code: 'RETRY_LIMIT' } });
        return;
      }
      const retryAt = Date.now() + delay;
      store.put({ ...room, dispatch: { ...room.dispatch, attempts, retryAt } });
      done(retryAt);
    });
  }

  function restartRetries() {
    return write(['rooms'], (tx, _, fail) => {
      watch(scopedItems(tx, 'rooms'), fail, rooms => {
        for (const room of rooms) {
          if (room.blocked?.code !== 'RETRY_LIMIT') continue;
          const { blocked, ...state } = room;
          tx.objectStore('rooms').put({ ...state, dispatch: { ...state.dispatch, attempts: 0, retryAt: 0 } });
        }
      });
    });
  }

  function rebase(remote) {
    return write(['rooms', 'journal'], (tx, _, fail) => {
      const store = tx.objectStore('rooms');
      watch(store.get([...scope, remote.id]), fail, room => {
        if (room?.blocked?.code !== 'ROOM_VERSION' || !Number.isSafeInteger(remote.version) ||
            remote.version < room.blocked.currentVersion) throw localError('conflict');
        watch(scopedItems(tx, 'journal'), fail, rows => {
          const pendingFields = new Set(rows.filter(row => row.roomId === room.id).map(row => row.field));
          const { blocked, dispatch, ...state } = room;
          store.put({ ...state, version: remote.version,
            mm: pendingFields.has('mm') ? state.mm : remote.mm,
            calculation: pendingFields.has('calculation') ? state.calculation : remote.calculation,
            plan: pendingFields.has('plan') ? state.plan : remote.plan });
        });
      });
    });
  }

  function repair(roomId) {
    return write(['rooms'], (tx, _, fail) => {
      const store = tx.objectStore('rooms');
      watch(store.get([...scope, roomId]), fail, room => {
        if (room?.blocked?.code !== 'INVALID_COMMAND' || room.localRevision <= room.dispatch.through)
          throw localError('correction');
        const { blocked, dispatch, ...state } = room;
        store.put(state);
      });
    });
  }

  return { prepare, snapshot, save, close, acquireLease, releaseLease, nextCommand,
    acknowledge, suspend, defer, restartRetries, rebase, repair };
}
