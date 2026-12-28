import { inspectStorage, localError, openLocalVisit } from '/src/local-session.mjs';
import { replay } from '/src/replay.mjs';
import { bathExample, bathFields, decodePlan, planResults } from '/src/vertical-model.mjs';

const $ = id => document.getElementById(id);
const show = text => { $('message').textContent = text; };
const format = value => String(value).replace('.', ',');
const form = $('piece'), frame = $('sketch');
const authChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('rivqo-exp015-auth') : null;
let identity, local, snapshot, activeRoom, compared, quoteState, deadline, working = false, shellReady = false;

async function request(path, data, session = identity) {
  const headers = session ? { 'X-Visit-Session': session.proof } : {};
  if (data) headers['Content-Type'] = 'application/json';
  const reply = await fetch('/offline/api/' + path, { method: data ? 'POST' : 'GET', headers, cache: 'no-store',
    body: data && JSON.stringify(data), signal: AbortSignal.timeout(10000) });
  const result = await reply.json();
  if (session && session !== identity) throw localError('session');
  if (!reply.ok) throw Object.assign(localError(result.code), { status: reply.status, currentVersion: result.currentVersion });
  return result;
}

function controls() {
  $('network').textContent = navigator.onLine ? 'Réseau disponible' : 'Hors connexion';
  $('login').querySelector('button').disabled = working || !navigator.onLine || !shellReady;
  $('prepare').disabled = working || !navigator.onLine;
  $('sync').disabled = working || !navigator.onLine || !snapshot?.journalCount || Boolean(snapshot.blocked.length);
  $('p3').disabled = working || !navigator.onLine;
  $('compare').disabled = working || !navigator.onLine;
  $('rebase').disabled = working || !navigator.onLine;
  $('save').disabled = working;
  $('calculate').disabled = working;
  for (const button of $('drafts').querySelectorAll('button')) {
    button.disabled = working || !navigator.onLine || Boolean(snapshot?.journalCount) || !quoteState?.quantity;
  }
}
function lock(message = 'Connectez-vous en ligne pour reprendre.') {
  local?.close();
  clearTimeout(deadline);
  local = identity = snapshot = compared = quoteState = activeRoom = null;
  $('login').hidden = false;
  $('login').reset();
  $('visit').hidden = $('logout').hidden = $('pieces').hidden = $('conflict').hidden = true;
  form.hidden = frame.hidden = true;
  frame.removeAttribute('src');
  form.reset();
  for (const id of ['quantities', 'drafts', 'comparison', 'source', 'quote-message', 'pending', 'storage']) $(id).replaceChildren();
  $('witness').hidden = true;
  show(message);
  controls();
}
authChannel?.addEventListener('message', () => lock('Le compte a changé dans un autre onglet.'));

const errors = {
  SOURCE_CHANGED: 'Métré obsolète. Confirmez le nouveau report ou le détachement.',
  LINK_MAP_REQUIRED: 'Le lien au métré demande une confirmation.',
  DOCUMENT_VERSION: 'Le devis a changé. Rechargez son état.',
  'floor-geometry': 'Le contour doit fermer avec les cotes saisies pour calculer le sol.',
  'opening-position': 'Renseignez la position de l’ouverture dans le mur.',
  'opening-bounds': 'L’ouverture dépasse les dimensions du mur.',
  'pose-above-ceiling': 'La hauteur de pose dépasse le plafond.',
  'not-prepared': 'Préparez la visite avant de commencer.',
  'invalid-plan': 'Vérifiez les dimensions et acceptez le contour avant d’enregistrer.',
  'no-sketch': 'Le croquis est indisponible ou contient une proposition à accepter.',
  'not-ready': 'La connexion ou la préparation du stockage est indisponible.',
  'session': 'La session a expiré. Reconnectez-vous.',
  'login': 'Vérifiez le compte et le code d’essai.'
};
async function perform(work) {
  if (working) return;
  working = true;
  controls();
  try {
    await work();
  } catch (error) {
    if ([401, 403].includes(error.status) && identity) lock(errors.session);
    else show(errors[error.code] ?? 'Action impossible. Vérifiez la saisie ou la connexion.');
  } finally { working = false; controls(); }
}

function openFrame(saved) {
  const send = () => frame.contentWindow.postMessage({ type: 'terrain-open', sketch: saved }, location.origin);
  if (!frame.hasAttribute('src')) {
    frame.addEventListener('load', send, { once: true });
    frame.src = '/sketch/';
  } else send();
}
function readSketch() {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); removeEventListener('message', receive); };
    const timer = setTimeout(() => { stop(); reject(localError('no-sketch')); }, 2500);
    function receive(event) {
      if (event.origin !== location.origin || event.source !== frame.contentWindow ||
          event.data?.type !== 'terrain-plan' || event.data.requestId !== requestId) return;
      stop();
      if (event.data.sketch) resolve(event.data.sketch);
      else reject(localError('no-sketch'));
    }
    addEventListener('message', receive);
    frame.contentWindow.postMessage({ type: 'terrain-read', requestId }, location.origin);
  });
}

function describe(data, room) {
  return room === 'P2' ? 'Hauteur de pose ' + format(data.poseMm / 1000) + ' m' :
    data.sketch.vertices.length + ' murs, plafond ' + format(data.ceilingMm / 1000) + ' m';
}
function quantities(rows) {
  const result = Object.entries(rows).flatMap(([label, amount]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = amount;
    return [dt, dd];
  });
  $('quantities').replaceChildren(...result);
}
async function calculate(data, room = activeRoom) {
  try {
    const r = await planResults(room, data);
    const measure = value => format(value.displayed) + ' ' + value.unit;
    quantities(room === 'P1' ?
      { 'Surface du sol sous hypothèse orthogonale': measure(r.floor), Périmètre: format(r.perimeterMm / 1000) + ' ml',
        'Murs nets de la porte': measure(r.net), 'Achat sol (+10 %)': measure(r.purchase) }
      : { 'Faïence nette': measure(r.net), 'Achat faïence (+10 %)': measure(r.purchase),
        'Hauteur sous plafond': format(data.ceilingMm / 1000) + ' m' });
    return true;
  } catch (error) {
    quantities({});
    show(errors[error.code] ?? 'Le relevé ne permet pas encore ce calcul.');
    return false;
  }
}
async function select(room) {
  activeRoom = room;
  const stored = snapshot.rooms.find(item => item.id === room);
  let data = decodePlan(room, stored.plan);
  if (!data && room === 'P2') {
    const fixture = await (await fetch('/datasets/DS-05.json')).json();
    data = bathExample(fixture.cases.find(item => item.id === 'S-room'));
  }
  form.reset();
  form.hidden = false;
  frame.hidden = $('bath').hidden = true;
  $('P1').setAttribute('aria-pressed', String(room === 'P1'));
  $('P2').setAttribute('aria-pressed', String(room === 'P2'));
  quantities({});
  const fields = room === 'P1' ? ['ceilingMm'] : bathFields;
  for (const field of fields) form.elements[field].value = data?.[field] ?? 2500;
  if (room === 'P1') {
    frame.hidden = false;
    openFrame(data?.sketch);
  } else $('bath').hidden = false;
  if (stored.plan) await calculate(data, room);
}
async function readPlan() {
  const room = activeRoom;
  if (!form.reportValidity()) throw localError('invalid-plan');
  const data = Object.fromEntries((room === 'P1' ? ['ceilingMm'] : bathFields)
    .map(field => [field, form.elements[field].valueAsNumber]));
  if (room === 'P1') data.sketch = await readSketch();
  const raw = JSON.stringify(data);
  if (!decodePlan(room, raw)) throw localError('invalid-plan');
  return { data, raw, room };
}

async function refresh() {
  snapshot = await local.snapshot();
  $('pieces').hidden = snapshot.rooms.length === 0;
  $('pending').textContent = snapshot.journalCount + ' modification' + (snapshot.journalCount === 1 ? '' : 's') + ' à synchroniser';
  $('conflict').hidden = !snapshot.blocked.length;
  if (!snapshot.blocked.length) clearComparison();
  controls();
}
function clearComparison() {
  compared = null;
  $('comparison').textContent = '';
  $('export').hidden = $('rebase').hidden = true;
}
async function synchronize() {
  const session = identity, current = () => identity === session && session.expiresAt > Date.now();
  await request('session');
  await replay({ store: local, current, send: command => request('rooms', command, session) });
  if (!current()) return;
  await refresh();
  show(snapshot.blocked.length ? 'Conflit de version. Ton relevé local est conservé.' :
    snapshot.journalCount ? 'Des modifications restent à synchroniser.' : 'Visite synchronisée.');
  await loadQuotes();
}
function actionButton(text, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.onclick = handler;
  return button;
}
function renderQuotes(data) {
  quoteState = data;
  $('source').textContent = data.quantity ? 'Faïence nette synchronisée · ' + format(data.quantity) + ' m²' :
    'Synchronisez un relevé du bain pour préparer le report.';
  $('witness').hidden = !data.signed;
  const names = { current: 'Métré à jour', changed: 'Métré obsolète', detached: 'Lien détaché' };
  const draftCards = data.quotes.map(quote => {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    const state = document.createElement('p');
    title.textContent = 'Devis ' + quote.name;
    card.id = 'quote-' + quote.name;
    state.textContent = quote.version ? format((quote.quantity / 100).toFixed(2)) + ' m² · ' + quote.status +
      ' · ' + (names[quote.source] ?? 'Source indisponible') : 'Aucune quantité reportée';
    card.append(title, state);
    const operation = (label, action) => actionButton(label, () => perform(async () => {
      $('quote-message').textContent = '';
      try {
        const updated = await request('devis', { action, quote: quote.name, documentVersion: quote.version,
          visitVersion: quoteState.visitVersion, confirm: true });
        renderQuotes(updated);
        $('quote-message').textContent = action === 'detach' ? 'Lien retiré. La quantité est conservée.' :
          action === 'validate' ? 'Devis ' + quote.name + ' validé.' : 'Devis ' + quote.name + ' actualisé.';
      } catch (error) {
        $('quote-message').textContent = errors[error.code] ?? 'Action impossible. Vérifiez la connexion.';
        if ([401, 403].includes(error.status)) throw error;
      }
    }));
    if (!quote.version || quote.status === 'Brouillon') {
      const controls = document.createElement('div');
      controls.className = 'tools';
      controls.append(operation(quote.version ? 'Confirmer l’actualisation' : 'Confirmer le report', 'report'));
      if (quote.version) {
        controls.append(operation('Valider le devis', 'validate'));
        if (quote.source !== 'detached') controls.append(operation('Confirmer le détachement', 'detach'));
      }
      card.append(controls);
    }
    return card;
  });
  $('drafts').replaceChildren(...draftCards);
  controls();
}
async function loadQuotes() {
  if (!navigator.onLine || !identity) return;
  try { renderQuotes(await request('devis')); }
  catch (error) {
    if ([401, 403].includes(error.status)) throw error;
    if (error.status === 422) $('source').textContent = errors[error.code] ?? 'Métré à vérifier.';
    else throw error;
    quoteState = null;
    controls();
  }
}

$('login').onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    const login = await request('login', Object.fromEntries(new FormData(event.currentTarget)), null);
    authChannel?.postMessage('login');
    if (!login.visitId) {
      lock('Ce compte n’a pas accès à la visite.');
      return;
    }
    identity = login;
    local = await openLocalVisit(login);
    deadline = setTimeout(() => lock(errors.session), Math.max(0, login.expiresAt - Date.now()));
    $('login').hidden = true;
    $('logout').hidden = $('visit').hidden = false;
    await refresh();
    await loadQuotes();
    show('Compte A connecté.');
  });
};
$('logout').onclick = () => void perform(async () => {
  if (navigator.onLine) await request('logout', {});
  authChannel?.postMessage('logout');
  lock();
});
$('prepare').onclick = () => void perform(async () => {
  await local.prepare((await request('prepared')).rooms);
  const storage = await inspectStorage();
  $('storage').textContent = storage.persisted ? 'Persistance accordée par le navigateur.' : 'Stockage local soumis à la rétention du navigateur.';
  await refresh();
  await select('P1');
  show('P1 et P2 sont disponibles sur cet appareil.');
});
$('p3').onclick = () => void perform(async () => {
  const { room } = await request('p3');
  show('P3 en lecture en ligne · ' + room.mm + ' mm.');
});
$('sync').onclick = () => void perform(synchronize);
for (const room of ['P1', 'P2']) $(room).onclick = () => void perform(() => select(room));
$('calculate').onclick = () => void perform(async () => {
  const { data, room } = await readPlan();
  if (await calculate(data, room)) show('Métrés calculés.');
});
form.onsubmit = event => {
  event.preventDefault();
  void perform(async () => {
    const { data, raw, room } = await readPlan();
    await local.save(room, 'plan', raw);
    await refresh();
    const available = await calculate(data, room);
    show('Enregistré sur cet appareil. À synchroniser.' + (available ? '' : ' Vérifiez la géométrie ou les dimensions pour calculer.'));
  });
};
$('compare').onclick = () => void perform(async () => {
  const room = snapshot.blocked[0].roomId;
  const { room: remote } = await request('rooms/' + room);
  const pending = snapshot.rooms.find(item => item.id === room);
  const own = decodePlan(room, pending.plan), other = decodePlan(room, remote.plan);
  compared = { remote, own, room };
  $('comparison').textContent = 'Sur cet appareil · ' + describe(own, room) + ' / Au bureau · ' +
    (other ? describe(other, room) : 'aucun relevé');
  $('export').hidden = $('rebase').hidden = false;
});
$('export').onclick = () => {
  if (!compared) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(compared.own, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'releve-' + compared.room + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
};
$('rebase').onclick = () => void perform(async () => {
  if (!compared) return;
  await local.rebase(compared.remote);
  await synchronize();
});
addEventListener('online', controls);
addEventListener('offline', () => { controls(); show('Hors connexion. P3 et les devis restent indisponibles.'); });
addEventListener('pagehide', () => lock());
lock();
if (isSecureContext && 'serviceWorker' in navigator && authChannel) {
  try {
    await navigator.serviceWorker.register('/essai/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    shellReady = true;
    controls();
  } catch { show(errors['not-ready']); }
} else show('Utilisez localhost ou une adresse HTTPS reconnue pour préparer l’essai.');
