import { inspectStorage, localError, openLocalVisit, retryDelaysMs } from '/src/local-session.mjs';
import { replay } from '/src/replay.mjs';

const $ = id => document.getElementById(id);
const login = $('login');
const roomForms = [
  [$('room-P1'), 'P1', 'mm'],
  [$('room-P2'), 'P2', 'mm'],
  [$('calc-P1'), 'P1', 'calculation']
];
const status = message => { $('status').textContent = message; };
const localState = message => { $('local-state').textContent = message; };
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('rivqo-poc-offline-auth') : null;
const p3Hint = 'P3 n’est pas préparée. La création de pièce est indisponible dans cet essai.';
let session = null, store = null, epoch = 0, pending = 0, busy = false, controlled = false, expiryTimer;
let persisted = false;
let syncJob = null, syncTimer, syncAgain = false, compared = null, sessionCheckAttempts = 0;
const syncState = message => { $('sync-state').textContent = message; };

function online() {
  $('network').textContent = navigator.onLine ? 'Réseau disponible' : 'Hors connexion';
  login.querySelector('button').disabled = busy || !navigator.onLine;
  $('prepare').disabled = busy || !navigator.onLine || !controlled || !channel;
  $('p3').disabled = busy || !navigator.onLine;
  $('verify').disabled = busy || !navigator.onLine;
  $('synchronize').disabled = !navigator.onLine || Boolean(syncJob) || !pending;
  if (!navigator.onLine) $('p3-state').textContent = p3Hint;
}

function controls(value) {
  busy = value;
  for (const [form] of roomForms) form.querySelector('button').disabled = value;
  online();
}

function lock(message = 'Connectez-vous en ligne pour reprendre une visite.') {
  epoch++;
  clearTimeout(expiryTimer);
  stopSync();
  store?.close();
  store = null;
  session = null;
  pending = 0;
  persisted = false;
  $('signed-in').textContent = '';
  $('account').hidden = true;
  $('visit').hidden = true;
  $('sync-panel').hidden = true;
  $('sync-issues').replaceChildren();
  $('conflict-dialog').close('close');
  $('conflict-local').textContent = '';
  $('conflict-remote').textContent = '';
  compared = null;
  syncState('');
  $('pending').textContent = '';
  $('storage').textContent = '';
  $('p3-state').textContent = p3Hint;
  $('logout-dialog').close('cancel');
  for (const [form] of roomForms) {
    form.reset();
    form.hidden = true;
  }
  localState('');
  login.reset();
  login.hidden = false;
  controls(false);
  status(message);
}

async function request(path, { method = 'GET', body, identity = session, signal } = {}) {
  const headers = {};
  if (identity) headers['X-Visit-Session'] = identity.proof;
  if (body) headers['Content-Type'] = 'application/json';
  const reply = await fetch('/offline/api/' + path, { method, headers, signal, cache: 'no-store',
    body: body && JSON.stringify(body) });
  const result = await reply.json();
  if (!reply.ok) {
    const error = localError(result.code);
    error.status = reply.status;
    error.currentVersion = result.currentVersion;
    throw error;
  }
  return result;
}

function showPending(count) {
  pending = count;
  $('pending').textContent = pending + (pending === 1 ? ' modification à synchroniser' : ' modifications à synchroniser');
  online();
}

function visibleState(data) {
  showPending(data.journalCount);
  showIssues(data.blocked);
  for (const [form, id, key] of roomForms) {
    const room = data.rooms.find(item => item.id === id);
    form.hidden = !room;
    form.elements[key].value = room?.[key] ?? '';
  }
}

function storageMessage() {
  if (!channel || !controlled) {
    $('storage').textContent = 'Préparation indisponible tant que la coque et le contrôle entre onglets ne sont pas actifs.';
  } else {
    $('storage').textContent = persisted ?
      'Persistance accordée par le navigateur. Les modifications restent à synchroniser.' :
      'Le navigateur ne garantit pas la conservation de ce stockage. Une purge peut effacer les brouillons.';
  }
}

async function whileSignedIn(action) {
  if (busy || !session) return;
  if (session.expiresAt <= Date.now()) {
    lock('Session expirée. Reconnectez-vous pour reprendre.');
    return;
  }
  const stamp = epoch;
  controls(true);
  try {
    await action(() => stamp === epoch);
  } catch (error) {
    if (stamp !== epoch) return;
    if ([401, 403].includes(error.status)) lock('Session interrompue. Reconnectez-vous avec votre compte.');
    else if (error.name === 'QuotaExceededError')
      localState('Non enregistré. Stockage local insuffisant.');
    else if (error instanceof TypeError)
      localState('Réseau indisponible. Aucun accusé serveur reçu.');
    else localState('Non enregistré. Vérifiez la visite préparée ou réessayez.');
  } finally {
    if (stamp === epoch) controls(false);
  }
}

login.onsubmit = async event => {
  event.preventDefault();
  if (busy || !navigator.onLine) return;
  const stamp = epoch;
  controls(true);
  try {
    const credentials = Object.fromEntries(new FormData(login));
    const identity = await request('login', { method: 'POST', body: credentials, identity: null });
    if (stamp !== epoch) return;
    session = identity;
    channel?.postMessage('lock');
    expiryTimer = setTimeout(() => lock('Session expirée. Reconnectez-vous pour reprendre.'), identity.expiresAt - Date.now());
    login.reset();
    login.hidden = true;
    $('account').hidden = false;
    $('signed-in').textContent = 'Compte ' + identity.owner;
    if (!identity.visitId) {
      status('Ce compte n’a accès à aucune visite de cette démonstration.');
      return;
    }
    $('visit').hidden = false;
    $('sync-panel').hidden = !identity.syncEnabled;
    status('Visite privée ouverte.');
    storageMessage();
    const local = await openLocalVisit(identity);
    if (stamp !== epoch) {
      local.close();
      return;
    }
    store = local;
    const data = await local.snapshot();
    if (stamp === epoch) {
      visibleState(data);
      if (data.journalCount) localState('Brouillons repris sur cet appareil. À synchroniser.');
      void synchronize();
    }
  } catch (error) {
    if (stamp === epoch) {
      if (session) lock('Le stockage local est indisponible.');
      else status(error.status === 401 ? 'Compte ou code incorrect.' : 'Connexion indisponible.');
    }
  } finally {
    if (stamp === epoch) controls(false);
  }
};

$('prepare').onclick = () => whileSignedIn(async current => {
  if (!navigator.onLine || !controlled || !channel || !store) return;
  localState('Préparation en cours…');
  const storage = await inspectStorage();
  if (!current()) return;
  const prepared = await request('prepared');
  if (!current()) return;
  await store.prepare(prepared.rooms);
  if (!current()) return;
  const data = await store.snapshot();
  if (!current()) return;
  persisted = storage.persisted;
  storageMessage();
  visibleState(data);
  localState('P1 et P2 sont disponibles sur cet appareil.');
});

for (const [form, id, key] of roomForms) {
  form.onsubmit = event => {
    event.preventDefault();
    const value = form.elements[key].valueAsNumber;
    whileSignedIn(async current => {
      if (!store || !channel || !controlled) throw localError('session');
      localState('Enregistrement local en cours…');
      const saved = await store.save(id, key, value);
      if (!current()) return;
      showPending(saved.journalCount);
      form.elements[key].value = saved.room[key];
      localState('Enregistré sur cet appareil. À synchroniser.');
      void synchronize();
    });
  };
}

$('verify').onclick = () => whileSignedIn(async current => {
  await request('session');
  if (current()) {
    status(session.syncEnabled ? 'Session vérifiée.' : 'Session vérifiée. Le journal reste en attente.');
    void synchronize();
  }
});
$('p3').onclick = () => whileSignedIn(async current => {
  const response = await request('p3');
  if (current() && navigator.onLine) $('p3-state').textContent = 'P3 en lecture en ligne · ' + response.room.mm + ' mm.';
});

function stopSync() {
  clearTimeout(syncTimer);
  syncAgain = false;
  sessionCheckAttempts = 0;
  syncJob?.abort();
  syncJob = null;
}

function scheduleSync(retryAt) {
  clearTimeout(syncTimer);
  if (!retryAt) return;
  syncTimer = setTimeout(() => void synchronize(), Math.max(50, retryAt - Date.now()));
}

function sendWithTimeout(path, options, jobSignal) {
  const timeout = new AbortController();
  const cancel = () => timeout.abort();
  const timer = setTimeout(() => timeout.abort(new DOMException('Timeout', 'TimeoutError')), 5000);
  jobSignal.addEventListener('abort', cancel, { once: true });
  return request(path, { ...options, signal: timeout.signal }).finally(() => {
    clearTimeout(timer);
    jobSignal.removeEventListener('abort', cancel);
  });
}

async function synchronize(manual = false) {
  if (!session?.syncEnabled || !store || !pending || !navigator.onLine || !controlled) return;
  if (syncJob) {
    syncAgain = true;
    return;
  }
  clearTimeout(syncTimer);
  const local = store, identity = session;
  const job = new AbortController();
  const current = () => syncJob === job && !job.signal.aborted;
  syncJob = job;
  online();
  if (manual) sessionCheckAttempts = 0;
  let sessionVerified = false;
  syncState('Vérification de la session et envoi en cours…');
  try {
    await sendWithTimeout('session', { identity }, job.signal);
    if (!current()) return;
    sessionVerified = true;
    sessionCheckAttempts = 0;
    if (manual) await local.restartRetries();
    const result = await replay({ store: local, current, send: command =>
      sendWithTimeout('rooms', { method: 'POST', body: command, identity }, job.signal) });
    if (!current()) return;
    const data = await local.snapshot();
    if (!current()) return;
    showPending(data.journalCount);
    showIssues(data.blocked);
    if (!pending) {
      localState('');
      syncState('Modifications synchronisées avec le serveur.');
    } else if (result.retryAt) {
      syncState('Modifications conservées. Nouvelle tentative programmée.');
      scheduleSync(result.retryAt);
    } else {
      syncState('Des modifications locales attendent une action.');
    }
  } catch (error) {
    if (!current()) return;
    if ([401, 403].includes(error.status)) {
      lock('Synchronisation suspendue. Reconnectez-vous avec le compte autorisé.');
    } else if (error.code === 'lease-lost') {
      syncState('Une autre synchronisation est en cours.');
      scheduleSync(Date.now() + retryDelaysMs[0]);
    } else if (!sessionVerified && sessionCheckAttempts < retryDelaysMs.length) {
      syncState('Vérification indisponible. Nouvelle tentative programmée.');
      scheduleSync(Date.now() + retryDelaysMs[sessionCheckAttempts++]);
    } else {
      syncState('Envoi suspendu. Les modifications restent sur cet appareil.');
    }
  } finally {
    if (current()) {
      syncJob = null;
      online();
      if (syncAgain) {
        syncAgain = false;
        void synchronize();
      }
    }
  }
}

function showIssues(issues) {
  const list = $('sync-issues');
  list.replaceChildren();
  for (const issue of issues) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    const button = document.createElement('button');
    button.type = 'button';
    if (issue.code === 'ROOM_VERSION') {
      label.textContent = issue.roomId + ' · Version serveur modifiée';
      button.textContent = 'Comparer ' + issue.roomId;
      button.onclick = () => void compare(issue.roomId);
    } else if (issue.code === 'INVALID_COMMAND') {
      label.textContent = issue.roomId + ' · Saisie à corriger';
      button.textContent = 'Renvoyer la saisie corrigée';
      button.onclick = () => void whileSignedIn(async current => {
        await store.repair(issue.roomId);
        if (current()) void synchronize();
      });
    } else if (issue.code === 'RETRY_LIMIT') {
      label.textContent = issue.roomId + ' · Tentatives automatiques épuisées';
      button.textContent = 'Relancer';
      button.onclick = () => void synchronize(true);
    } else {
      label.textContent = issue.roomId + ' · Demande en conflit';
      item.append(label);
      list.append(item);
      continue;
    }
    item.append(label, button);
    list.append(item);
  }
}

function compare(roomId) {
  return whileSignedIn(async current => {
    const remote = (await request('rooms/' + roomId)).room;
    if (!current()) return;
    const { rooms } = await store.snapshot();
    if (!current()) return;
    const local = rooms.find(room => room.id === roomId);
    compared = { local, remote };
    const describe = room => 'v' + room.version + ' · cote ' + (room.mm ?? 'à saisir') +
      (room.mm === null ? '' : ' mm') + ' · calcul ' + (room.calculation ?? 'à saisir');
    $('conflict-local').textContent = 'Sur cet appareil · ' + describe(local);
    $('conflict-remote').textContent = 'Sur le serveur · ' + describe(remote);
    $('conflict-dialog').returnValue = '';
    $('conflict-dialog').showModal();
  });
}

$('synchronize').onclick = () => void synchronize(true);
$('conflict-dialog').onclose = () => {
  const selection = compared;
  compared = null;
  if (!selection || $('conflict-dialog').returnValue !== 'rebase') return;
  void whileSignedIn(async current => {
    await store.rebase(selection.remote);
    if (!current()) return;
    const state = await store.snapshot();
    if (!current()) return;
    visibleState(state);
    void synchronize();
  });
};
$('download-local').onclick = () => {
  if (!compared) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(compared.local, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rivqo-brouillon-' + compared.local.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function logout() {
  const identity = session;
  const connected = navigator.onLine;
  lock('Visite verrouillée. Reconnectez-vous en ligne pour reprendre.');
  channel?.postMessage('lock');
  if (connected && identity) request('logout', { method: 'POST', identity }).catch(() => {});
}

$('logout').onclick = () => {
  if (pending || busy) {
    $('logout-dialog').returnValue = '';
    $('logout-dialog').showModal();
  } else logout();
};
$('logout-dialog').onclose = () => {
  if ($('logout-dialog').returnValue === 'leave') logout();
};

if (channel) channel.onmessage = event => {
  if (event.data === 'lock') lock('Session changée dans un autre onglet. Reconnectez-vous pour reprendre.');
};

addEventListener('offline', () => { stopSync(); online(); });
addEventListener('online', () => { online(); void synchronize(); });
addEventListener('pagehide', () => lock());
addEventListener('pageshow', event => {
  if (event.persisted) lock();
});

if ('serviceWorker' in navigator) {
  const workerReady = () => {
    controlled = Boolean(navigator.serviceWorker.controller);
    online();
    if (session?.visitId) storageMessage();
    void synchronize();
  };
  navigator.serviceWorker.addEventListener('controllerchange', workerReady);
  navigator.serviceWorker.register('/offline/sw.js').then(workerReady, () => {
    if (session?.visitId) storageMessage();
  });
}

online();
