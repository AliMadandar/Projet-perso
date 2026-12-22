import { wallAcquisition } from '../src/acquisition-contract.mjs';
import { parseDistance, MeterError } from '../src/units.mjs';

const $ = id => document.getElementById(id);
const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });

export const displayLength = mm => decimal.format(mm / 1000) + ' m';

export function setupCapture(onCommit) {
  const panel = $('capture-panel'), form = $('capture-form');
  const input = form.elements.distance, unit = form.elements.unit;
  const acquisition = wallAcquisition();
  let context = null, armed = null, replacement = null, shotTimer = null, serial = 0;
  const status = text => { $('capture-feedback').textContent = text; };

  function refreshControls() {
    $('arm-capture').hidden = Boolean(armed || replacement);
    $('simulate-shot').hidden = !armed;
    $('simulate-shot').disabled = shotTimer !== null;
    $('cancel-capture').hidden = !armed && !replacement;
    $('confirm-capture').hidden = !replacement;
    $('manual-capture').disabled = Boolean(armed || replacement);
    input.disabled = shotTimer !== null || Boolean(replacement);
    unit.disabled = input.disabled;
    $('example-distance').disabled = input.disabled;
  }

  function cancel(text = '') {
    clearTimeout(shotTimer);
    shotTimer = null;
    armed = null;
    replacement = null;
    acquisition.cancel();
    status(text);
    refreshControls();
  }

  function update(next) {
    panel.hidden = !next;
    if (context?.id !== next?.id || context?.measure !== next?.measure || context?.preset !== next?.preset) {
      cancel();
      input.value = next?.measure?.raw ?? (next?.preset == null ? '' : String(next.preset));
      unit.value = next?.measure?.unit ?? 'mm';
    }
    context = next;
    const preset = $('example-distance');
    preset.hidden = next?.preset == null;
    if (!preset.hidden) preset.textContent = 'Charger la cote d’exemple · ' + displayLength(next.preset);
    if (!next) return;
    $('capture-title').textContent = 'Mesurer le mur ' + next.index;
    $('capture-current').textContent = next.measure ? displayLength(next.measure.mm) +
      (next.measure.source === 'simulated' ? ' · tir simulé' : ' · saisie manuelle') : 'Cote à saisir';
  }

  function candidate() {
    try {
      return { mm: parseDistance(input.value, unit.value), raw: input.value, unit: unit.value };
    } catch (error) {
      if (!(error instanceof MeterError)) throw error;
      status('Saisissez une longueur comprise entre 1 mm et 200 m. Exemple en mètres : 2,500.');
      input.focus();
      return null;
    }
  }

  function apply(target, measure) {
    if (context?.id !== target) return;
    armed = null;
    if (context.measure && (context.measure.mm !== measure.mm || context.measure.source !== measure.source)) {
      replacement = { target, measure };
      status('Remplacer ' + displayLength(context.measure.mm) + ' par ' + displayLength(measure.mm) + ' ?');
      refreshControls();
      $('confirm-capture').focus();
      return;
    }
    commit(target, measure);
  }

  function commit(target, measure) {
    cancel();
    if (onCommit(target, measure)) {
      status((measure.source === 'simulated' ? 'Tir simulé associé au mur ' : 'Cote saisie pour le mur ') +
        context.index + ' · ' + displayLength(measure.mm) + '.');
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (!context || armed || replacement) return;
    const value = candidate();
    if (value) apply(context.id, { ...value, source: 'manual' });
  };

  $('example-distance').onclick = () => {
    if (context?.preset == null || input.disabled) return;
    input.value = String(context.preset);
    unit.value = 'mm';
    status(armed ? 'Cote d’exemple chargée. Lancez le tir simulé.' :
      'Cote d’exemple chargée. Enregistrez-la à la main ou lancez un tir simulé.');
  };

  $('arm-capture').onclick = () => {
    if (!context) return;
    armed = acquisition.arm(context.id);
    status('Mur ' + context.index + ' armé. Lancez le tir simulé.');
    refreshControls();
    $('simulate-shot').focus();
  };

  $('simulate-shot').onclick = () => {
    if (!armed || shotTimer !== null) return;
    const value = candidate();
    if (!value) return;
    const event = { ...armed, event_id: 'mock-' + (++serial), kind: 'distance', final: true,
      value: value.raw, unit: value.unit };
    status('Tir simulé en cours…');
    shotTimer = setTimeout(() => {
      shotTimer = null;
      const result = acquisition.receive(event);
      if (result.status === 'accepted') apply(result.target, result.measure);
      else refreshControls();
    }, 350);
    refreshControls();
  };

  $('confirm-capture').onclick = () => {
    if (replacement && replacement.target === context?.id)
      commit(replacement.target, replacement.measure);
  };
  $('cancel-capture').onclick = () => {
    cancel('Prise de mesure annulée.');
    $('arm-capture').focus();
  };

  return { update, cancel };
}
