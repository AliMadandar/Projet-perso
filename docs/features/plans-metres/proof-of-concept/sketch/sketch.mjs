import { analyseStroke, distance, firstCrossing, maxSamples, projectCorners, strokeClosingRadius } from '../src/sketch.mjs';
import { solve } from '../src/geometry.mjs';
import { clockwiseWalls } from '../src/acquisition-contract.mjs';
import { setupCapture, describeMeasure, displayLength } from './capture.mjs';

const $ = id => document.getElementById(id);
const svg = $('surface'), drawing = $('drawing');
const svgNs = 'http://www.w3.org/2000/svg';
const messages = {
  open: 'Le tracé reste ouvert. Vérifiez le raccord en pointillé avant de relier les deux points.',
  crossing: 'Le trait se croise au repère rouge. Corrigez un sommet ou reprenez en mode Coin par coin.',
  ambiguous: 'Certains angles sont ambigus. Corrigez les sommets avant de continuer.',
  'few-corners': 'Tracez au moins quatre coins.',
  'too-many-corners': 'Le tracé comporte plus de 100 sommets. Simplifiez-le.',
  'zero-edge': 'Deux sommets se confondent.',
  flat: 'Le contour est aplati. Corrigez les sommets.',
  fold: 'La projection replie un mur. Corrigez les sommets.'
};
const emptyPlan = () => ({ vertices: [], openings: [], calculations: [], measurements: {} });
const camera = { scale: 1, x: 0, y: 0 };
const touchPoints = new Map();
const history = [], redo = [];
let plan = emptyPlan(), draft = null, selected = null, mode = 'draw';
let cornerPath = [], cornerIssue = null, cornerPointer = null;
let stroke = null, gesture = null, frame = 0, serial = 0, openingId = null, pendingPlan = null;
const uid = () => String(++serial);
const vertex = point => ({ id: uid(), point });
const pointsOf = vertices => vertices.map(item => item.point);
const liveVertices = () => draft?.vertices ?? plan.vertices;
const currentWall = () => liveVertices().find(item => item.id === selected);
const wallIndex = vertices => vertices.findIndex(item => item.id === selected);
const message = text => { $('status').textContent = text; };
const capture = setupCapture({
  walls: () => clockwiseWalls(plan.vertices),
  onSelect: selectWall,
  onCommit(target, measure) {
    if (mode !== 'inspect' || draft || selected !== target) return false;
    put({ ...plan, measurements: { ...plan.measurements, [target]: measure } });
    return true;
  },
  onRestore(target, measure, prior) {
    if (plan.measurements[target] !== measure) return;
    const measurements = { ...plan.measurements };
    if (prior) measurements[target] = prior;
    else delete measurements[target];
    put({ ...plan, measurements });
  }
});

function showClosureDetails(walls, residuals) {
  const axes = [
    { label: 'Axe du mur 1', directions: ['E', 'W'] },
    { label: 'Axe perpendiculaire', directions: ['S', 'N'] }
  ];
  const entries = axes.flatMap(({ label, directions }, axis) => {
    const gap = Math.abs(residuals[axis]);
    if (gap === 0) return [];
    const sides = directions.map(direction => {
      const group = walls.map((wall, index) => ({ ...wall, number: index + 1 })).filter(wall => wall.dir === direction);
      const total = group.reduce((sum, wall) => sum + wall.mm, 0);
      const numbers = group.map(wall => wall.number).join(', ');
      return group.length ? (group.length > 1 ? 'murs ' : 'mur ') + numbers + ' à ' + displayLength(total) :
        'aucun mur dans ce sens';
    });
    const displayGap = gap < 1000 ? gap + ' mm' : displayLength(gap);
    const item = document.createElement('li');
    item.textContent = label + ' · écart de ' + displayGap + ' (' + sides.join(' contre ') + ').';
    return [item];
  });
  const details = $('closure-details');
  details.replaceChildren(...entries);
  details.hidden = !entries.length;
}

function measureOverview() {
  const overview = $('measured-overview');
  $('closure-details').hidden = true;
  overview.hidden = Boolean(draft) || !plan.vertices.length || mode !== 'inspect';
  if (overview.hidden) return;
  const list = plan.vertices.map(vertex => plan.measurements[vertex.id]?.mm ?? null);
  const known = list.filter(mm => mm !== null).length;
  const prefix = known + ' / ' + list.length + ' murs cotés';
  if (known < list.length) {
    overview.textContent = prefix;
    return;
  }
  const angles = plan.vertices.map(({ point: [x, y] }, i) => {
    const [nx, ny] = plan.vertices[(i + 1) % plan.vertices.length].point;
    return Math.atan2(ny - y, nx - x);
  });
  const compass = ['E', 'S', 'W', 'N'];
  const walls = angles.map((angle, i) => ({
    id: plan.vertices[i].id, mm: list[i], dir: compass[(Math.round((angle - angles[0]) / (Math.PI / 2)) + 4) % 4]
  }));
  const model = solve(walls);
  if (model.status !== 'exact-hypothesis') {
    overview.textContent = prefix + (model.reason === 'closure'
      ? ' · Le contour ne ferme pas avec ces cotes.' : ' · Le contour est incohérent avec ces cotes.');
    if (model.reason === 'closure') showClosureDetails(walls, model.residualMm);
    return;
  }
  const simulated = Object.values(plan.measurements).some(measure => measure.source === 'simulated');
  const area = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(model.areaMm2) / 1000000);
  overview.textContent = (simulated ? 'Surface simulée' : 'Surface') + ' sous hypothèse orthogonale · ' +
    area + ' m² · périmètre ' + displayLength(model.perimeterMm);
}


function svgNode(name, attrs) {
  const node = document.createElementNS(svgNs, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function screen([x, y]) {
  return [x * camera.scale + camera.x, y * camera.scale + camera.y];
}

function paint() {
  frame = 0;
  const nodes = [], vertices = liveVertices();
  const proposal = draft?.result;
  const preview = proposal?.status === 'proposal' ? proposal.points : pointsOf(vertices);
  const ids = proposal?.status === 'proposal' ? proposal.order.map(i => vertices[i].id) : vertices.map(v => v.id);
  const placing = mode === 'corners';
  const trace = stroke?.points ?? (placing ? cornerPath : draft?.raw);
  const drawRawOnly = ['open', 'crossing'].includes(proposal?.reason) && draft?.raw?.length;
  for (const [i, point] of (placing || stroke ? [] : preview).entries()) {
    const [x1, y1] = screen(point);
    const [x2, y2] = screen(preview[(i + 1) % preview.length]);
    const id = ids[i];
    const attributes = { x1, y1, x2, y2, 'data-wall': id };
    if (!drawRawOnly) {
      const measured = !draft && plan.measurements[id];
      nodes.push(svgNode('line', { ...attributes, class: 'wall' + (id === selected ? ' selected' : '') +
        (measured ? ' measured' : '') }));
      nodes.push(svgNode('line', { ...attributes, class: 'hit' }));
    }
    if (draft && !stroke) nodes.push(svgNode('circle', { cx: x1, cy: y1, r: 5, class: 'corner', 'data-corner': id }));
    if (!draft && !stroke) {
      for (const item of plan.openings.filter(o => o.wall === id)) {
        const f = item.position / 100;
        nodes.push(svgNode('circle', { cx: x1 + f * (x2 - x1), cy: y1 + f * (y2 - y1),
          r: 6, class: 'opening', 'data-opening': item.id }));
      }
    }
  }
  const hint = $('gesture-hint');
  hint.hidden = true;
  if (trace?.length) {
    const visible = trace.map(screen);
    nodes.push(svgNode('polyline', { points: visible.map(point => point.join(',')).join(' '),
      class: 'trace' + (stroke || placing ? ' live' : '') }));
    const first = visible[0], last = visible.at(-1);
    const radius = placing ? 22 : strokeClosingRadius(visible);
    const ready = trace.length >= 4 && distance(first, last) <= radius;
    const showGap = proposal?.reason === 'open' && !stroke && !placing;
    if (stroke || placing || showGap) {
      if (visible.length > 1) {
        nodes.push(svgNode('line', { x1: last[0], y1: last[1], x2: first[0], y2: first[1],
          class: 'closure-link' + (ready ? ' ready' : '') }));
      }
      nodes.push(svgNode('circle', { cx: first[0], cy: first[1], r: radius,
        class: 'start-ring' + (ready ? ' ready' : '') }));
      nodes.push(svgNode('circle', { cx: first[0], cy: first[1], r: 4, class: 'start-dot' }));
      if (visible.length > 1 && !ready) {
        nodes.push(svgNode('circle', { cx: last[0], cy: last[1], r: 4, class: 'end-dot' }));
      }
      if (placing) {
        for (const [cx, cy] of visible.slice(1)) nodes.push(svgNode('circle', { cx, cy, r: 4, class: 'placed-corner' }));
      }
      hint.hidden = false;
      hint.dataset.ready = String(ready);
      hint.textContent = placing ? visible.length + (visible.length === 1 ? ' coin posé' : ' coins posés') :
        showGap ? 'Raccord à vérifier' : ready ? 'Relâchez pour fermer' : 'Revenez au point de départ';
    }
  }
  const crossing = placing ? cornerIssue : proposal?.crossing;
  if (crossing && !stroke) {
    const [x, y] = screen(crossing);
    nodes.push(svgNode('circle', { cx: x, cy: y, r: 11, class: 'crossing-marker' }));
    nodes.push(svgNode('path', { d: 'M' + (x-4) + ',' + (y-4) + 'L' + (x+4) + ',' + (y+4) +
      'M' + (x+4) + ',' + (y-4) + 'L' + (x-4) + ',' + (y+4), class: 'crossing-icon' }));
  }
  drawing.replaceChildren(...nodes);
}

function schedulePaint() {
  if (!frame) frame = requestAnimationFrame(paint);
}

function button(label, data = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  Object.assign(element.dataset, data);
  return element;
}

function render() {
  const active = document.activeElement?.dataset;
  const vertices = liveVertices();
  const usable = draft?.result.status === 'proposal';
  const review = Boolean(draft?.review);
  const wall = currentWall();
  const i = wallIndex(vertices);
  $('review-label').hidden = !usable || !review;
  $('review').checked = Boolean(draft?.reviewed);
  $('accept').hidden = !usable;
  $('accept').disabled = !usable || (review && !draft.reviewed);
  $('undo').disabled = !draft && !history.length && !cornerPath.length;
  $('finish-corners').hidden = mode !== 'corners';
  $('finish-corners').disabled = cornerPath.length < 4;
  $('retry-stroke').hidden = !draft || usable;
  $('redo').disabled = Boolean(draft) || !redo.length;
  $('close-stroke').hidden = draft?.result.reason !== 'open';
  $('restore-detail').hidden = !review || !draft?.detail?.length || draft.detail.length > 100;
  $('cancel-draft').hidden = !draft;
  $('wall-detail').hidden = !wall;
  $('draw').setAttribute('aria-pressed', String(mode === 'draw'));
  $('corner-mode').setAttribute('aria-pressed', String(mode === 'corners'));
  $('instructions').textContent = ({
    draw: 'Tracez les murs en un geste. Revenez dans le cercle de départ et relâchez.',
    corners: 'Touchez les coins dans l’ordre des murs. Utilisez Fermer le contour pour relier le dernier au premier.',
    pan: 'Glissez pour déplacer le plan ou pincez pour zoomer.',
    inspect: draft ? 'Sélectionnez un sommet pour corriger le contour.' : 'Sélectionnez un mur sur le plan ou dans la liste pour le mesurer.'
  })[mode];
  $('pan').setAttribute('aria-pressed', String(mode === 'pan'));
  svg.dataset.mode = mode;

  const items = vertices.map((item, index) => {
    const li = document.createElement('li');
    const measure = !draft && plan.measurements[item.id];
    const control = button('Mur ' + (index + 1) + (measure ? ' · ' + displayLength(measure.mm) : ''), { choose: item.id });
    control.setAttribute('aria-pressed', String(item.id === selected));
    li.append(control);
    return li;
  });
  $('walls').replaceChildren(...items);
  if (active?.choose) $('walls').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });

  if (wall) {
    $('wall-title').textContent = 'Mur ' + (i + 1);
    const measure = !draft && plan.measurements[wall.id];
    $('wall-state').textContent = measure ? describeMeasure(measure) : 'Longueur inconnue · angles supposés';
    $('calc-count').textContent = '';
    $('openings').replaceChildren();
    $('add-opening').disabled = Boolean(draft);
    if (!draft) {
      const count = plan.calculations.filter(item => item.wall === selected).length;
      if (count) $('calc-count').textContent = count + (count === 1 ? ' calcul lié' : ' calculs liés');
      for (const item of plan.openings.filter(o => o.wall === selected)) {
        const li = document.createElement('li');
        li.append(button(item.kind, { opening: item.id }));
        $('openings').append(li);
      }
    }
  }
  capture.update(wall && !draft && mode === 'inspect' ? {
    id: wall.id, index: i + 1, measure: plan.measurements[wall.id], preset: plan.demoLengths?.[i]
  } : null);
  measureOverview();
  schedulePaint();
}

function selectWall(id) {
  selected = id;
  $('corner-form').hidden = true;
  render();
}

function setMode(next) {
  if (mode === 'corners' && next !== 'corners') {
    cornerPath = [];
    cornerIssue = null;
    cornerPointer = null;
  }
  mode = next;
  render();
}

function fit() {
  const points = mode === 'corners' ? cornerPath : draft?.raw?.length ? draft.raw : pointsOf(liveVertices());
  if (!points.length) Object.assign(camera, { scale: 1, x: 0, y: 0 });
  else {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    const scale = Math.max(0.1, Math.min(4, (svg.clientWidth - 36) / (w || 1), (svg.clientHeight - 36) / (h || 1)));
    Object.assign(camera, { scale, x: (svg.clientWidth - scale * w) / 2 - x * scale,
      y: (svg.clientHeight - scale * h) / 2 - y * scale });
  }
  schedulePaint();
}

function zoom(multiplier, center = [svg.clientWidth / 2, svg.clientHeight / 2]) {
  const scale = Math.max(0.1, Math.min(8, camera.scale * multiplier));
  const factor = scale / camera.scale;
  camera.x = center[0] - (center[0] - camera.x) * factor;
  camera.y = center[1] - (center[1] - camera.y) * factor;
  camera.scale = scale;
  schedulePaint();
}

function describeDraft() {
  const { result, review } = draft;
  if (result.status !== 'proposal') return message(messages[result.reason]);
  const count = result.points.length;
  const reflex = result.reflexCorners;
  const outline = count + ' murs repérés · ' + reflex + (reflex === 1 ? ' angle rentrant.' : ' angles rentrants.');
  if (result.closureAdjusted) {
    return message(outline + ' Les extrémités ont été rapprochées. Vérifiez le tracé d’origine.');
  }
  message(review ? outline + ' Le trait a été simplifié. Vérifiez le décroché sur le tracé d’origine.' : outline);
}

function useStroke(points, forceClose = false, sampled = false, view = { scale: 1, x: 0, y: 0 }) {
  // Les seuils de reconnaissance suivent les pixels CSS du geste, même après zoom.
  const transform = points => points?.map(([x, y]) => [(x - view.x) / view.scale, (y - view.y) / view.scale]);
  const result = analyseStroke(points.map(([x, y]) => [x * view.scale + view.x, y * view.scale + view.y]),
    { close: forceClose });
  result.points = transform(result.points);
  result.corners = transform(result.corners);
  if (result.crossing) result.crossing = transform([result.crossing])[0];
  draft = { result, raw: transform(result.raw), detail: transform(result.detail), sampled, view,
    review: Boolean(result.review || sampled), vertices: (result.corners ?? []).map(vertex) };
  selected = draft.vertices[0]?.id ?? null;
  $('corner-form').hidden = true;
  describeDraft();
  setMode('inspect');
}

function editVertices(vertices) {
  const points = pointsOf(vertices);
  const result = projectCorners(points);
  if (result.reason === 'crossing') result.crossing = firstCrossing(points)?.point;
  draft = { ...draft, vertices, result, reviewed: false, demoLengths: undefined };
  describeDraft();
  setMode('inspect');
}

function put(next) {
  history.push(plan);
  redo.length = 0;
  plan = next;
  draft = null;
  if (!plan.vertices.some(item => item.id === selected)) selected = plan.vertices[0]?.id ?? null;
  $('corner-form').hidden = true;
  setMode(plan.vertices.length ? 'inspect' : 'draw');
}

function affectedReferences(vertices) {
  const edgeList = points => new Map(points.map((v, i) => [v.id, [v.point, points[(i + 1) % points.length].point]]));
  const before = edgeList(plan.vertices), after = edgeList(vertices);
  const lost = new Set([...before.keys()].filter(id => !after.has(id) ||
    before.get(id).some(([x, y], i) => Math.hypot(x - after.get(id)[i][0], y - after.get(id)[i][1]) > 0.001)));
  return { openings: plan.openings.filter(o => !lost.has(o.wall)),
    calculations: plan.calculations.filter(c => !lost.has(c.wall)),
    measurements: Object.fromEntries(Object.entries(plan.measurements).filter(([id]) => !lost.has(id))) };
}

$('accept').onclick = () => {
  if ($('accept').disabled) return;
  const { order, points } = draft.result;
  const vertices = points.map((point, i) => ({ id: draft.vertices[order[i]].id, point }));
  const references = affectedReferences(vertices);
  const lost = plan.openings.length - references.openings.length;
  const calculations = plan.calculations.length - references.calculations.length;
  const measurements = Object.keys(plan.measurements).length - Object.keys(references.measurements).length;
  const next = { vertices, ...references, demoLengths: draft.demoLengths };
  if (lost || calculations || measurements) {
    pendingPlan = next;
    const removed = [[lost, 'ouverture'], [calculations, 'calcul'], [measurements, 'cote']]
      .filter(([count]) => count).map(([count, name]) => count + ' ' + name + (count > 1 ? 's' : ''));
    $('replace-effects').textContent = 'Cette modification retirera les éléments concernés (' + removed.join(', ') + ').';
    $('replace-dialog').returnValue = '';
    $('replace-dialog').showModal();
    return;
  }
  put(next);
  message('Contour accepté.');
};

$('replace-dialog').onclose = () => {
  if ($('replace-dialog').returnValue === 'apply' && pendingPlan) {
    put(pendingPlan);
    message('Contour corrigé. Les références concernées ont été retirées.');
  }
  pendingPlan = null;
};

function cancelDraft() {
  draft = null;
  if (!plan.vertices.some(item => item.id === selected)) selected = plan.vertices[0]?.id ?? null;
  $('corner-form').hidden = true;
  setMode(plan.vertices.length ? 'inspect' : 'draw');
  message('Proposition abandonnée.');
}

$('cancel-draft').onclick = cancelDraft;
$('undo').onclick = () => {
  capture.cancel();
  if (mode === 'corners' && cornerPath.length) {
    cornerPath.pop();
    cornerIssue = null;
    render();
    message('Dernier coin retiré.');
    return;
  }
  if (draft) return cancelDraft();
  if (!history.length) return;
  redo.push(plan);
  plan = history.pop();
  selected = plan.vertices[0]?.id ?? null;
  $('corner-form').hidden = true;
  setMode(plan.vertices.length ? 'inspect' : 'draw');
  message('Modification annulée.');
};
$('redo').onclick = () => {
  capture.cancel();
  if (!redo.length) return;
  history.push(plan);
  plan = redo.pop();
  selected = plan.vertices[0]?.id ?? null;
  setMode(plan.vertices.length ? 'inspect' : 'draw');
  message('Modification rétablie.');
};

$('review').onchange = event => {
  draft.reviewed = event.currentTarget.checked;
  render();
};
function startDrawing() {
  setMode('draw');
  message('Posez le doigt ou la souris sur un coin pour commencer.');
}
$('draw').onclick = startDrawing;
$('retry-stroke').onclick = () => {
  cancelDraft();
  startDrawing();
};
$('corner-mode').onclick = () => {
  draft = null;
  $('corner-form').hidden = true;
  setMode('corners');
  message('Touchez le premier coin du contour.');
};
$('finish-corners').onclick = () => {
  const vertices = cornerPath.map(vertex);
  selected = vertices[0].id;
  editVertices(vertices);
};
$('pan').onclick = () => setMode(mode === 'pan' ? 'inspect' : 'pan');
$('zoom-in').onclick = () => zoom(1.25);
$('zoom-out').onclick = () => zoom(0.8);
$('fit').onclick = fit;
$('close-stroke').onclick = () => useStroke(draft.raw, true, draft.sampled, draft.view);
$('restore-detail').onclick = () => {
  const detail = draft.detail.map(vertex);
  selected = detail[0].id;
  editVertices(detail);
};
$('manual').onclick = () => {
  const existing = liveVertices();
  const vertices = existing.length ? existing : [[30, 30], [230, 30], [230, 180], [30, 180]].map(vertex);
  selected = vertices[0].id;
  editVertices(vertices);
  fit();
  editCurrent();
};

$('example').onclick = async () => {
  try {
    const fixtures = await Promise.all(['DS-04', 'DS-02'].map(async name => {
      const response = await fetch('../datasets/' + name + '.json');
      if (!response.ok) throw new Error(name);
      return response.json();
    }));
    useStroke(fixtures[0].cases.find(item => item.id === 'U-L').points_css);
    draft.demoLengths = fixtures[1].cases.find(item => item.id === 'G-L').lengths_mm;
    fit();
  } catch {
    message('Impossible de charger l’exemple en L.');
  }
};

$('load').onclick = () => {
  const points = [[0, 0]];
  for (let i = 0; i < 14; i++) points.push([(i + 1) * 28, i * 18], [(i + 1) * 28, (i + 1) * 18]);
  points.push([0, 14 * 18]);
  const vertices = points.map(vertex);
  const openings = vertices.slice(0, 20).map(v => ({
    id: uid(), wall: v.id, kind: 'Fenêtre', width: 1200, height: 1000, position: 50
  }));
  const calculations = vertices.slice(0, 20).map(v => ({ wall: v.id }));
  selected = vertices[0].id;
  put({ ...emptyPlan(), vertices, openings, calculations });
  fit();
  message('Pièce fictive chargée : 30 murs, 20 ouvertures et 20 calculs.');
};

$('walls').onclick = event => {
  const option = event.target.closest('[data-choose]');
  if (option) selectWall(option.dataset.choose);
};

function editCurrent() {
  const wall = currentWall();
  if (!wall) return;
  const form = $('corner-form');
  [form.elements.x.value, form.elements.y.value] = wall.point;
  form.hidden = false;
  form.elements.x.focus();
}

$('edit').onclick = editCurrent;
$('corner-form').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  const point = [form.elements.x.valueAsNumber, form.elements.y.valueAsNumber];
  editVertices(liveVertices().map(v => v.id === selected ? { ...v, point } : v));
};

$('split').onclick = () => {
  const vertices = [...liveVertices()], i = wallIndex(vertices);
  const a = vertices[i].point, b = vertices[(i + 1) % vertices.length].point;
  const extra = vertex([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  vertices.splice(i + 1, 0, extra);
  selected = extra.id;
  editVertices(vertices);
};

$('remove').onclick = () => {
  const vertices = liveVertices().filter(v => v.id !== selected);
  selected = vertices[0]?.id ?? null;
  editVertices(vertices);
};

function openOpening(id, trigger) {
  const item = plan.openings.find(o => o.id === id);
  if (item) selectWall(item.wall);
  openingId = item?.id ?? null;
  const { elements } = $('opening-form');
  elements.kind.value = item?.kind ?? 'Fenêtre';
  elements.width.value = item?.width ?? '';
  elements.height.value = item?.height ?? '';
  elements.position.value = item?.position ?? 50;
  $('opening-dialog').showModal();
  $('opening-dialog').onclose = () => {
    elements.width.value = '';
    elements.height.value = '';
    const fallback = trigger?.dataset.opening ? $('openings').querySelector('[data-opening="' + openingId + '"]') :
      $('walls').querySelector('[aria-pressed="true"]');
    (trigger?.isConnected && trigger instanceof HTMLButtonElement ? trigger : fallback)?.focus();
  };
}

$('add-opening').onclick = event => openOpening(null, event.currentTarget);
$('openings').onclick = event => {
  const trigger = event.target.closest('[data-opening]');
  if (trigger) openOpening(trigger.dataset.opening, trigger);
};
$('dismiss-opening').onclick = () => $('opening-dialog').close();
$('opening-form').onsubmit = event => {
  event.preventDefault();
  const { elements } = event.currentTarget;
  const item = { id: openingId ?? uid(), wall: selected, kind: elements.kind.value,
    width: elements.width.valueAsNumber || null, height: elements.height.valueAsNumber || null,
    position: elements.position.valueAsNumber };
  put({ ...plan, openings: [...plan.openings.filter(o => o.id !== item.id), item] });
  $('opening-dialog').close();
  message(item.width && item.height ? 'Ouverture enregistrée.' : 'Ouverture enregistrée · dimensions incomplètes.');
};
$('theme').onchange = event => {
  const value = event.currentTarget.value;
  if (value) document.documentElement.dataset.theme = value;
  else delete document.documentElement.dataset.theme;
};

function local(pointer) {
  const box = svg.getBoundingClientRect();
  return [pointer.clientX - box.left, pointer.clientY - box.top];
}

function world([x, y]) {
  return [(x - camera.x) / camera.scale, (y - camera.y) / camera.scale];
}

function sample(pointer) {
  const point = world(local(pointer));
  if (stroke.points.length === maxSamples) {
    stroke.points = stroke.points.filter((_, i) => i % 2 === 0 || i === maxSamples - 1);
    stroke.sampled = true;
  }
  stroke.points.push(point);
}

function stopStroke(text) {
  if (!stroke) return;
  stroke = null;
  message(text);
  schedulePaint();
}

function gestureView() {
  const [a, b] = touchPoints.values();
  if (!a) return null;
  if (!b) return { center: a, spread: 0 };
  return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], spread: Math.hypot(a[0] - b[0], a[1] - b[1]) };
}

// La navigation de Rivqo reconnaît le balayage avec des événements touch
// en remontée. Les gestes commencés dans le plan appartiennent au plan.
svg.addEventListener('touchstart', event => event.stopPropagation(), { passive: true });

svg.addEventListener('pointerdown', event => {
  if (event.button !== 0 || mode === 'inspect') return;
  svg.setPointerCapture(event.pointerId);
  const position = local(event);
  touchPoints.set(event.pointerId, position);
  if (mode === 'corners') {
    cornerPointer = touchPoints.size === 1 ? { id: event.pointerId, position } : null;
    return;
  }
  if (mode === 'pan') {
    gesture = gestureView();
    return;
  }
  if (touchPoints.size > 1) {
    stopStroke('Tracé interrompu par un second doigt. Le contour précédent est conservé.');
    return;
  }
  stroke = { id: event.pointerId, points: [], sampled: false, camera: { ...camera } };
  message('');
  sample(event);
  schedulePaint();
});

svg.addEventListener('pointermove', event => {
  if (!touchPoints.has(event.pointerId)) return;
  const position = local(event);
  touchPoints.set(event.pointerId, position);
  if (cornerPointer?.id === event.pointerId && distance(cornerPointer.position, position) > 9) {
    cornerPointer = null;
  }
  if (mode === 'pan' && gesture) {
    const next = gestureView();
    if (gesture.spread && next.spread) zoom(next.spread / gesture.spread, gesture.center);
    camera.x += next.center[0] - gesture.center[0];
    camera.y += next.center[1] - gesture.center[1];
    gesture = next;
    schedulePaint();
  }
  if (stroke?.id !== event.pointerId) return;
  const coalesced = event.getCoalescedEvents?.();
  for (const point of coalesced?.length ? coalesced : [event]) sample(point);
  schedulePaint();
});

svg.addEventListener('pointerup', event => {
  touchPoints.delete(event.pointerId);
  gesture = gestureView();
  if (mode === 'corners' && cornerPointer?.id === event.pointerId) {
    const position = local(event);
    const start = cornerPointer.position;
    cornerPointer = null;
    if (distance(start, position) <= 9) placeCorner(world(position));
    return;
  }
  if (stroke?.id !== event.pointerId) return;
  sample(event);
  const completed = stroke;
  stroke = null;
  useStroke(completed.points, false, completed.sampled, completed.camera);
});

function interrupt(event) {
  if (cornerPointer?.id === event.pointerId) cornerPointer = null;
  touchPoints.delete(event.pointerId);
  gesture = gestureView();
  if (stroke?.id === event.pointerId) stopStroke('Tracé interrompu. Le contour précédent est conservé.');
}
svg.addEventListener('pointercancel', interrupt);
svg.addEventListener('lostpointercapture', interrupt);
window.addEventListener('resize', () => {
  stopStroke('Tracé interrompu par le changement de taille.');
  touchPoints.clear();
  cornerPointer = null;
  gesture = null;
  fit();
});
window.addEventListener('blur', () => {
  capture.suspend();
  stopStroke('Tracé interrompu. Le contour précédent est conservé.');
  touchPoints.clear();
  cornerPointer = null;
  gesture = null;
});
function placeCorner(point) {
  const previous = cornerPath.at(-1);
  if (previous && distance(screen(previous), screen(point)) < 6) return;
  if (cornerPath.length >= 4 && distance(screen(cornerPath[0]), screen(point)) <= 22) {
    $('finish-corners').click();
    return;
  }
  if (cornerPath.length >= 100) return message('Le contour contient déjà 100 coins.');
  const next = [...cornerPath, point];
  const crossing = firstCrossing(next, false);
  if (crossing) {
    cornerIssue = crossing.point;
    schedulePaint();
    message('Ce segment croiserait le contour au repère rouge. Touchez un autre point.');
    return;
  }
  cornerPath = next;
  cornerIssue = null;
  render();
  message(cornerPath.length < 4 ? 'Touchez le coin suivant.' : 'Ajoutez un coin ou fermez le contour.');
}

svg.onclick = event => {
  if (mode !== 'inspect') return;
  const { wall, corner, opening } = event.target.dataset;
  if (opening) openOpening(opening, event.target);
  else if (corner) {
    selectWall(corner);
    editCurrent();
  } else if (wall) selectWall(wall);
};

render();
message('Tracez un contour ou ouvrez l’exemple en L.');

// Le démonstrateur réemploie le croquis, avec des messages limités à sa page parente.
if (window.parent !== window) {
  addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    if (event.data?.type === 'terrain-read') {
      const { vertices, measurements, openings, demoLengths } = plan;
      event.source.postMessage({ type: 'terrain-plan', requestId: event.data.requestId,
        sketch: draft ? null : { vertices, measurements, openings, demoLengths } }, location.origin);
    }
    if (event.data?.type === 'terrain-open') {
      document.body.dataset.manual = 'true';
      capture.cancel();
      const saved = event.data.sketch;
      if (!saved) return;
      serial = Math.max(serial, ...saved.vertices.map(v => Number(v.id)), ...saved.openings.map(o => Number(o.id)));
      plan = { ...emptyPlan(), ...saved };
      draft = null;
      selected = plan.vertices[0]?.id ?? null;
      history.length = 0;
      redo.length = 0;
      setMode(plan.vertices.length ? 'inspect' : 'draw');
      fit();
    }
  });
}
