import { inspectStorage, localError, openLocalVisit } from '/src/local-session.mjs';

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

function online() {
  $('network').textContent = navigator.onLine ? 'Réseau disponible' : 'Hors connexion';
  login.querySelector('button').disabled = busy || !navigator.onLine;
  $('prepare').disabled = busy || !navigator.onLine || !controlled || !channel;
  $('p3').disabled = busy || !navigator.onLine;
  $('verify').disabled = busy || !navigator.onLine;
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
  store?.close();
  store = null;
  session = null;
  pending = 0;
  persisted = false;
  $('signed-in').textContent = '';
  $('account').hidden = true;
  $('visit').hidden = true;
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

async function request(path, { method = 'GET', body, identity = session } = {}) {
  const headers = {};
  if (identity) headers['X-Visit-Session'] = identity.proof;
  if (body) headers['Content-Type'] = 'application/json';
  const reply = await fetch('/offline/api/' + path, { method, headers, cache: 'no-store',
    body: body && JSON.stringify(body) });
  const result = await reply.json();
  if (!reply.ok) {
    const error = localError(result.code);
    error.status = reply.status;
    throw error;
  }
  return result;
}

function showPending(count) {
  pending = count;
  $('pending').textContent = pending + (pending === 1 ? ' modification à synchroniser' : ' modifications à synchroniser');
}

function visibleState(data) {
  showPending(data.journalCount);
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
    });
  };
}

$('verify').onclick = () => whileSignedIn(async current => {
  await request('session');
  if (current()) status('Session vérifiée. Le journal reste en attente.');
});
$('p3').onclick = () => whileSignedIn(async current => {
  const response = await request('p3');
  if (current() && navigator.onLine) $('p3-state').textContent = 'P3 en lecture en ligne · ' + response.room.mm + ' mm.';
});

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

addEventListener('offline', online);
addEventListener('online', online);
addEventListener('pagehide', () => lock());
addEventListener('pageshow', event => {
  if (event.persisted) lock();
});

if ('serviceWorker' in navigator) {
  const workerReady = () => {
    controlled = Boolean(navigator.serviceWorker.controller);
    online();
    if (session?.visitId) storageMessage();
  };
  navigator.serviceWorker.addEventListener('controllerchange', workerReady);
  navigator.serviceWorker.register('/offline/sw.js').then(workerReady, () => {
    if (session?.visitId) storageMessage();
  });
}

online();
