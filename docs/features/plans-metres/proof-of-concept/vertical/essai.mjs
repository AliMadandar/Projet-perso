import { inspectStorage, localError, openLocalVisit } from '/src/local-session.mjs';
import { replay } from '/src/replay.mjs';
import { bathExample, bathFields, decodePlan, planResults } from '/src/vertical-model.mjs';

const $ = id => document.getElementById(id);
const show = text => { $('message').textContent = text; };
const format = value => String(value).replace('.', ',');
const form = $('piece'), sketchHost = $('sketch');
const mobile = matchMedia('(max-width: 53rem), (pointer: coarse) and (hover: none)');
let sketch, step = 'visit', editingAcceptedOutline = false;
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
  document.body.dataset.offline = String(!navigator.onLine);
  $('login').querySelector('button').disabled = working || !navigator.onLine || !shellReady;
  $('prepare').disabled = working || !navigator.onLine;
  $('sync').disabled = working || !navigator.onLine || !snapshot?.journalCount || Boolean(snapshot.blocked.length);
  $('review-sync').disabled = $('sync').disabled;
  $('review-save').disabled = working;
  $('open-quotes').disabled = !navigator.onLine;
  $('review-quotes').disabled = !navigator.onLine;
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
  form.hidden = sketchHost.hidden = true;
  $('modify-sketch').hidden = $('review-metrics').hidden = true;
  sketch?.loadSketch();
  showStep('visit', false);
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

function showStep(next, focus = true) {
  if (next !== step) show('');
  if (next !== 'outline') editingAcceptedOutline = false;
  step = next;
  document.body.dataset.step = next;
  const name = activeRoom === 'P2' ? 'Bain' : 'Pièce en L';
  const titles = { visit: 'Visite V1', outline: 'Tracé', measure: 'Cotes · ' + name, review: 'Métrés · ' + name, quotes: 'Devis' };
  const nav = $('stage-nav');
  nav.hidden = !identity || !mobile.matches;
  $('stage-title').textContent = titles[next];
  $('back-step').hidden = next === 'visit';
  $('back-step').setAttribute('aria-label', next === 'review' || editingAcceptedOutline ? 'Retour aux cotes' : 'Retour à la visite');
  if (focus && !nav.hidden) {
    window.scrollTo(0, 0);
    $('stage-title').focus({ preventScroll: true });
  }
  if (sketch && !sketchHost.hidden && (next === 'outline' || next === 'measure')) {
    requestAnimationFrame(sketch.fit);
  }
}

async function loadEditor() {
  if (sketch) return;
  const response = await fetch('/sketch/');
  if (!response.ok) throw localError('no-sketch');
  const template = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('[data-sketch]');
  if (!template) throw localError('no-sketch');
  const editor = document.importNode(template, true);
  editor.dataset.manual = 'true';
  const main = editor.querySelector('main');
  const content = document.createElement('div');
  content.className = main.className;
  content.append(...main.childNodes);
  main.replaceWith(content);
  sketchHost.append(editor);
  try {
    sketch = await import('/sketch/sketch.mjs');
  } catch (error) {
    editor.remove();
    throw error;
  }
  editor.addEventListener('contour-accepted', () => {
    if (mobile.matches) showStep('measure');
  });
}

function placePreparation() {
  const parent = $(mobile.matches && snapshot?.rooms.length ? 'visit-secondary' : 'visit-primary');
  if ($('prepare').parentElement !== parent) parent.prepend($('prepare'));
}

function desktopOrMobile() {
  placePreparation();
  $('visit-options').open = !mobile.matches;
  if (!identity) return;
  if (sketch) $('wall-list').open = !mobile.matches;
  showStep(step, false);
}
mobile.addEventListener('change', desktopOrMobile);
desktopOrMobile();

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
  const previous = activeRoom;
  activeRoom = room;
  if (room === 'P1') await loadEditor();
  if (!identity) return;
  const stored = snapshot.rooms.find(item => item.id === room);
  let data = decodePlan(room, stored.plan);
  if (!data && room === 'P2') {
    const fixture = await (await fetch('/datasets/DS-05.json')).json();
    data = bathExample(fixture.cases.find(item => item.id === 'S-room'));
  }
  form.reset();
  form.hidden = false;
  sketchHost.hidden = $('bath').hidden = $('review-metrics').hidden = true;
  $('modify-sketch').hidden = room !== 'P1';
  $('P1').setAttribute('aria-pressed', String(room === 'P1'));
  $('P2').setAttribute('aria-pressed', String(room === 'P2'));
  quantities({});
  const fields = room === 'P1' ? ['ceilingMm'] : bathFields;
  for (const field of fields) form.elements[field].value = data?.[field] ?? 2500;
  if (room === 'P1') {
    sketchHost.hidden = false;
    $('wall-list').open = !mobile.matches;
    if (previous !== 'P1' || stored.plan) sketch.loadSketch(data?.sketch);
  } else $('bath').hidden = false;
  $('review-quotes').hidden = room !== 'P2';
  const stage = room === 'P1' && mobile.matches && !sketch.readSketch() ? 'outline' : 'measure';
  showStep(stage);
  if (!mobile.matches && stored.plan) {
    $('review-metrics').hidden = false;
    await calculate(data, room);
  }
}
async function readPlan() {
  const room = activeRoom;
  if (!form.reportValidity()) throw localError('invalid-plan');
  const data = Object.fromEntries((room === 'P1' ? ['ceilingMm'] : bathFields)
    .map(field => [field, form.elements[field].valueAsNumber]));
  if (room === 'P1') {
    data.sketch = sketch?.readSketch();
    if (!data.sketch) throw localError('no-sketch');
  }
  const raw = JSON.stringify(data);
  if (!decodePlan(room, raw)) throw localError('invalid-plan');
  return { data, raw, room };
}

async function refresh() {
  snapshot = await local.snapshot();
  $('pieces').hidden = snapshot.rooms.length === 0;
  placePreparation();
  $('visit-actions').dataset.pending = String(snapshot.journalCount > 0);
  const pendingText = snapshot.journalCount + ' modification' + (snapshot.journalCount === 1 ? '' : 's') + ' à synchroniser';
  $('pending').textContent = pendingText;
  $('review-pending').textContent = pendingText;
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
  if (snapshot.blocked.length && mobile.matches) showStep('visit');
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
    $('open-quotes').hidden = false;
    showStep('visit');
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
  if (!mobile.matches) await select('P1');
  else $('P1').focus({ preventScroll: true });
  show('P1 et P2 sont disponibles sur cet appareil.');
});
$('p3').onclick = () => void perform(async () => {
  const { room } = await request('p3');
  show('P3 en lecture en ligne · ' + room.mm + ' mm.');
});
$('sync').onclick = $('review-sync').onclick = () => void perform(synchronize);
for (const room of ['P1', 'P2']) $(room).onclick = () => void perform(() => select(room));
$('modify-sketch').onclick = () => {
  editingAcceptedOutline = true;
  sketch.openOutline();
  showStep('outline');
};
$('back-step').onclick = () => {
  if (editingAcceptedOutline) {
    sketch.discardOutline();
    showStep('measure');
  } else if (step === 'review') showStep('measure');
  else showStep('visit');
};
for (const id of ['open-quotes', 'review-quotes']) $(id).onclick = () => void perform(async () => {
  await loadQuotes();
  showStep('quotes');
});
$('calculate').onclick = () => void perform(async () => {
  const { data, room } = await readPlan();
  $('review-metrics').hidden = false;
  if (mobile.matches) showStep('review');
  if (await calculate(data, room)) show('Métrés calculés.');
});
async function savePlan() {
  const { data, raw, room } = await readPlan();
  await local.save(room, 'plan', raw);
  await refresh();
  $('review-metrics').hidden = false;
  const available = await calculate(data, room);
  show('Enregistré sur cet appareil. À synchroniser.' + (available ? '' : ' Vérifiez la géométrie ou les dimensions pour calculer.'));
}
$('review-save').onclick = () => void perform(savePlan);
form.onsubmit = event => {
  event.preventDefault();
  void perform(savePlan);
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
