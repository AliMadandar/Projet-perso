// IndexedDB expérimental. Les identités proviennent de la session en mémoire.
export const localDatabase = 'rivqo-poc-offline-v1';
const publicRoom = ({ id, version, mm, calculation }) => ({ id, version, mm, calculation });
const validValue = value => Number.isInteger(value) && value >= 1 && value <= 200000;
export const localError = code => Object.assign(new Error(code), { code });

function openDatabase() {
  const request = indexedDB.open(localDatabase, 1);
  return new Promise((resolve, reject) => {
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('rooms', { keyPath: ['owner', 'installation', 'visitId', 'id'] })
        .createIndex('byVisit', ['owner', 'installation', 'visitId']);
      db.createObjectStore('journal', { keyPath: ['owner', 'installation', 'visitId', 'requestId'] })
        .createIndex('byVisit', ['owner', 'installation', 'visitId']);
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
    return { rooms: rooms.map(publicRoom), journalCount };
  }

  function prepare(rooms) {
    if (!Array.isArray(rooms) || !rooms.length ||
        rooms.some(room => !room?.id || !Number.isInteger(room.version) || room.version < 1 ||
          (room.mm !== null && !validValue(room.mm)))) throw localError('fixture');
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
    if (!['mm', 'calculation'].includes(field) || !validValue(value)) throw localError('invalid-value');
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

  return { prepare, snapshot, save, close };
}
