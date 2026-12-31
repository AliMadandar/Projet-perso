import { wallAcquisition } from '../src/acquisition-contract.mjs';
import { parseDistance, MeterError } from '../src/units.mjs';

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });

export const displayLength = mm => decimal.format(mm / 1000) + ' m';
export const describeMeasure = measure => displayLength(measure.mm) + ' · ' + {
  simulated: 'tir simulé', keyboard: 'saisie clavier confirmée', manual: 'saisie manuelle'
}[measure.source];

export function setupCapture({ lookup: $, onCommit, onSelect, onRestore, walls }) {
  const panel = $('capture-panel'), form = $('capture-form');
  const input = form.elements.distance, unit = form.elements.unit;
  const keyboardInput = $('keyboard-distance'), profile = $('capture-profile');
  const acquisition = wallAcquisition();
  let context = null, proposal = null, shotTimer = null, serial = 0, editing = false, lastCommit = null;
  const status = text => { $('capture-feedback').textContent = text; };

  function refreshControls() {
    const { armed, guide, connection } = acquisition;
    const ready = connection === 'ready', keyboard = acquisition.profile?.transport === 'keyboard';
    const guiding = Boolean(guide?.target), busy = Boolean(armed || proposal);
    $('arm-capture').hidden = !ready || busy || guiding;
    $('arm-capture').textContent = keyboard ? 'Armer le champ clavier' : 'Armer le tir simulé';
    $('start-guide').hidden = !ready || !acquisition.profile?.guided || busy || guiding;
    $('simulate-shot').hidden = !armed || keyboard;
    $('simulate-shot').disabled = shotTimer !== null;
    $('keyboard-capture').hidden = !armed || !keyboard;
    $('pause-guide').hidden = !guiding || guide.paused;
    $('skip-guide').hidden = !guiding || !armed || shotTimer !== null;
    $('resume-guide').hidden = !ready || !guiding || !guide.paused;
    $('undo-guide').hidden = !guide?.last || !lastCommit || Boolean(proposal) || shotTimer !== null;
    $('cancel-capture').hidden = !busy && !guiding;
    $('cancel-capture').textContent = guiding ? 'Arrêter le guidage' : 'Annuler la prise';
    $('confirm-capture').hidden = !proposal;
    $('manual-capture').hidden = busy;
    $('manual-capture').disabled = busy;
    input.disabled = shotTimer !== null || Boolean(proposal);
    unit.disabled = input.disabled;
    $('example-distance').disabled = input.disabled;
    $('capture-connection').textContent = ready ? 'Simuler une coupure' : 'Reconnecter le simulateur';
    $('deny-capture').disabled = connection === 'denied';
  }

  function clearPending() {
    clearTimeout(shotTimer);
    shotTimer = null;
    proposal = null;
    keyboardInput.value = '';
  }

  function cancel(text = '') {
    acquisition.cancel();
    clearPending();
    lastCommit = null;
    status(text);
    refreshControls();
  }

  function suspend(text) {
    const target = acquisition.guide?.target;
    if (!acquisition.armed && !proposal && !target) return;
    acquisition.pause();
    clearPending();
    status(text ?? (target ? 'Prise suspendue. Reprenez le guidage sur le mur ' + context.index + '.' :
      'Prise suspendue. Armez de nouveau le mur pour reprendre.'));
    refreshControls();
  }

  function update(next) {
    panel.hidden = !next;
    if (context?.id !== next?.id || context?.measure !== next?.measure || context?.preset !== next?.preset) {
      if (!editing) cancel();
      input.value = next?.measure?.raw ?? (next?.preset == null ? '' : String(next.preset));
      unit.value = next?.measure?.unit ?? 'mm';
    }
    context = next;
    const preset = $('example-distance');
    preset.hidden = next?.preset == null;
    if (!preset.hidden) preset.textContent = 'Charger la cote d’exemple · ' + displayLength(next.preset);
    if (!next) return;
    $('capture-title').textContent = 'Mesurer le mur ' + next.index;
    $('capture-current').textContent = next.measure ? describeMeasure(next.measure) : 'Cote à saisir';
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

  function select(target) {
    if (context?.id === target) return;
    editing = true;
    try { onSelect(target); } finally { editing = false; }
  }

  function awaitShot(token) {
    if (!token) return;
    select(token.target);
    refreshControls();
    if (acquisition.profile.transport === 'keyboard') {
      status('Champ clavier armé pour le mur ' + context.index + '. Saisissez une distance avec son unité puis appuyez sur Entrée.');
      keyboardInput.focus();
    } else {
      status('Mur ' + context.index + ' armé. Lancez le tir simulé.');
      $('simulate-shot').focus();
    }
  }

  function apply({ target, measure, status: result }) {
    if (context?.id !== target) return;
    if (result === 'confirmation' || context.measure) {
      proposal = { target, measure };
      status(context.measure ? 'Remplacer ' + displayLength(context.measure.mm) + ' par ' + displayLength(measure.mm) + ' ?' :
        'Confirmer ' + displayLength(measure.mm) + ' pour le mur ' + context.index + ' ?');
      refreshControls();
      $('confirm-capture').focus();
      return;
    }
    commit(target, measure);
  }

  function commit(target, measure) {
    clearPending();
    const before = context;
    editing = true;
    let saved;
    try { saved = onCommit(target, measure); } finally { editing = false; }
    if (!saved) return cancel();
    const guided = measure.source === 'simulated' && acquisition.guide?.target === target;
    if (!guided) {
      cancel();
      const label = { simulated: 'Tir simulé associé au mur ', manual: 'Cote saisie pour le mur ',
        keyboard: 'Cote clavier confirmée pour le mur ' };
      status(label[measure.source] + before.index + ' · ' + displayLength(measure.mm) + '.');
      return;
    }
    lastCommit = { target, measure, prior: before.measure };
    const next = acquisition.complete(target);
    if (next) awaitShot(next);
    else refreshControls();
    status('Mur ' + before.index + ' coté · ' + displayLength(measure.mm) + '. ' +
      (next ? 'Mur ' + context.index + ' armé.' : 'Fin du guidage.'));
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (!context || acquisition.armed || proposal) return;
    const value = candidate();
    if (!value) return;
    if (context.measure?.mm === value.mm) {
      status('Cote déjà enregistrée pour le mur ' + context.index + ' · ' + displayLength(value.mm) + '.');
      return;
    }
    apply({ target: context.id, measure: { ...value, source: 'manual' } });
  };

  $('example-distance').onclick = () => {
    if (context?.preset == null || input.disabled) return;
    input.value = String(context.preset);
    unit.value = 'mm';
    status(acquisition.armed ? 'Cote d’exemple chargée.' :
      'Cote d’exemple chargée. Enregistrez-la à la main ou lancez un tir simulé.');
  };

  $('arm-capture').onclick = () => {
    if (context) awaitShot(acquisition.arm(context.id));
  };
  $('start-guide').onclick = () => {
    if (!context) return;
    lastCommit = null;
    awaitShot(acquisition.startGuide(walls(), context.id));
  };
  $('pause-guide').onclick = () => {
    suspend('Guidage en pause sur le mur ' + context.index + '.');
    $('resume-guide').focus();
  };
  $('resume-guide').onclick = () => awaitShot(acquisition.resume());
  $('skip-guide').onclick = () => {
    const before = context.index;
    const next = acquisition.skip();
    if (next) awaitShot(next);
    else refreshControls();
    status('Mur ' + before + ' passé. ' + (next ? 'Mur ' + context.index + ' armé.' : 'Fin du guidage.'));
  };
  $('undo-guide').onclick = () => {
    if (!lastCommit || !acquisition.rewind(lastCommit.target)) return;
    clearPending();
    const { target, measure, prior } = lastCommit;
    lastCommit = null;
    select(target);
    editing = true;
    try { onRestore(target, measure, prior); } finally { editing = false; }
    status('Dernière prise annulée. Reprenez sur le mur ' + context.index + '.');
    refreshControls();
    $('resume-guide').focus();
  };

  $('simulate-shot').onclick = () => {
    if (!acquisition.armed || shotTimer !== null) return;
    const value = candidate();
    if (!value) return;
    const event = { ...acquisition.armed, event_id: acquisition.profile.finalIdentity ? 'mock-' + (++serial) : undefined,
      kind: 'distance', final: true, value: value.raw, unit: value.unit };
    status('Tir simulé en cours…');
    shotTimer = setTimeout(() => {
      shotTimer = null;
      const result = acquisition.receive(event);
      if (result.status !== 'ignored') apply(result);
      else refreshControls();
    }, 350);
    refreshControls();
  };

  keyboardInput.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const result = acquisition.receiveKeyboard(acquisition.armed, keyboardInput.value,
      { focused: document.activeElement === keyboardInput, key: event.key });
    if (result.status === 'confirmation') apply(result);
    else status('Saisissez une distance avec son unité. Exemple : 2,500 m.');
  };
  keyboardInput.onblur = () => {
    if (acquisition.armed && acquisition.profile.transport === 'keyboard')
      suspend('Champ clavier désarmé. Armez-le de nouveau pour reprendre.');
  };
  function leaveCapture(event) {
    if (!panel.contains(event.target) && (acquisition.armed || proposal)) suspend();
  }
  document.addEventListener('focusin', leaveCapture);
  document.addEventListener('pointerdown', leaveCapture);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspend();
  });

  profile.onchange = () => {
    cancel();
    acquisition.connect(profile.value);
    status(acquisition.profile.guided ? 'Profil simulé prêt pour une prise libre ou guidée.' :
      'Prise libre avec confirmation. Guidage indisponible pour ce profil.');
    refreshControls();
  };
  $('capture-connection').onclick = () => {
    clearPending();
    if (acquisition.connection === 'ready') {
      acquisition.disconnect();
      status('Simulateur déconnecté. La saisie manuelle reste disponible.');
    } else {
      acquisition.connect(profile.value);
      status(acquisition.guide?.target ? 'Simulateur reconnecté. Confirmez la reprise sur le mur ' + context.index + '.' :
        'Simulateur reconnecté. Armez une cible pour reprendre.');
    }
    refreshControls();
  };
  $('deny-capture').onclick = () => {
    clearPending();
    acquisition.connect(profile.value, false);
    status('Accès au simulateur refusé. La saisie manuelle reste disponible.');
    refreshControls();
  };
  $('confirm-capture').onclick = () => {
    if (proposal && proposal.target === context?.id) commit(proposal.target, proposal.measure);
  };
  $('cancel-capture').onclick = () => {
    cancel('Prise de mesure annulée.');
    (acquisition.connection === 'ready' ? $('arm-capture') : input).focus();
  };

  refreshControls();
  return { update, cancel, suspend };
}
