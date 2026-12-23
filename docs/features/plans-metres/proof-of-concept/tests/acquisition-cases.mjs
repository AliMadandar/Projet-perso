import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { clockwiseWalls, wallAcquisition } from '../src/acquisition-contract.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const fixture = read('datasets/DS-10.json');
export const fixtureHash = createHash('sha256').update(fixture).digest('hex');
assert.equal(fixtureHash, JSON.parse(read('evidence/EXP-001/hashes.json'))['datasets/DS-10.json']);
const cases = Object.fromEntries(JSON.parse(fixture).cases.map(item => [item.id, item]));
export const { seed, count } = cases['B-sim50'];

const shot = (scope, id, fields) => ({
  ...scope, event_id: id, kind: 'distance', final: true, value: '2500', unit: 'mm', ...fields
});

function equal(trace) {
  const mock = wallAcquisition('s1');
  const [first, duplicate, next] = cases['B-equal'].sequence;
  assert.ok(mock.startGuide(['AB', 'BC'], 'AB'));
  trace(first, mock.receive(first), 'accepted', 'AB');
  assert.equal(mock.armed, null);
  const scope = mock.complete('AB');
  assert.equal(scope.target, 'BC');
  trace(duplicate, mock.receive(duplicate), 'ignored');
  const retargeted = { ...first, ...scope };
  trace(retargeted, mock.receive(retargeted), 'ignored');
  trace(next, mock.receive(next), 'accepted', 'BC');
  assert.equal(mock.complete('BC'), null);
  assert.equal(mock.guide.target, null);
}

function noise(trace, checks) {
  const check = label => checks.push(label);
  const mock = wallAcquisition('s1');
  const unarmed = shot({ session: 's1', target: 'AB', generation: 1 }, 'first');
  trace(unarmed, mock.receive(unarmed), 'ignored');
  check('unarmed');

  const scope = mock.startGuide(['AB', 'BC', 'CD'], 'AB');
  const valid = shot(scope, 'first');
  for (const [label, patch] of [
    ['non final', { final: false }], ['area', { kind: 'area' }], ['volume', { kind: 'volume' }],
    ['old generation', { generation: 0 }], ['old session', { session: 'old' }],
    ['missing eventId', { event_id: undefined }], ['wrong target', { target: 'BC' }],
    ['memory', { origin: 'memory' }], ['invalid distance', { value: '0' }], ['unknown unit', { unit: 'in' }]
  ]) {
    const event = { ...valid, ...patch };
    trace(event, mock.receive(event), 'ignored');
    check(label);
    assert.deepEqual(mock.armed, scope);
  }
  for (let i = 0; i < 128; i++) {
    const event = shot(scope, 'continuous-' + i, { final: false, value: String(1000 + i) });
    trace(event, mock.receive(event), 'ignored');
  }
  assert.equal(mock.guide.target, 'AB');
  check('continuous stream');

  mock.pause();
  trace(valid, mock.receive(valid), 'ignored');
  assert.equal(mock.guide.target, 'AB');
  const resumed = mock.resume();
  assert.equal(resumed.target, 'AB');
  trace(valid, mock.receive(valid), 'ignored');
  const accepted = shot(resumed, 'new');
  trace(accepted, mock.receive(accepted), 'accepted', 'AB');
  check('pause');
  assert.equal(mock.complete('AB').target, 'BC');
  assert.equal(mock.skip().target, 'CD');
  assert.equal(mock.rewind('AB'), true);
  assert.deepEqual(mock.guide, { target: 'AB', paused: true, last: null });
  const rewound = mock.resume();
  const afterUndoReplay = shot(rewound, 'new');
  trace(afterUndoReplay, mock.receive(afterUndoReplay), 'ignored');
  check('skip and undo');

  const inFlight = shot(rewound, 'in-flight');
  mock.disconnect();
  trace(inFlight, mock.receive(inFlight), 'ignored');
  assert.equal(mock.resume(), null);
  check('disconnect');
  assert.equal(mock.connect('reliable'), 'ready');
  trace(inFlight, mock.receive(inFlight), 'ignored');
  const reconnected = mock.resume();
  assert.equal(reconnected.target, 'AB');
  assert.notEqual(reconnected.session, rewound.session);
  trace(inFlight, mock.receive(inFlight), 'ignored');
  const fresh = shot(reconnected, 'fresh');
  trace(fresh, mock.receive(fresh), 'accepted', 'AB');
  assert.equal(mock.complete('AB').target, 'BC');
  check('reconnect delayed');

  const afterDeny = shot(mock.armed, 'denied');
  assert.equal(mock.connect('reliable', false), 'denied');
  trace(afterDeny, mock.receive(afterDeny), 'ignored');
  assert.equal(mock.resume(), null);
  assert.equal(mock.startGuide(['AB', 'BC'], 'BC'), null);
  check('permission denied');
  assert.equal(mock.connect('unknown'), 'unsupported');
  assert.equal(mock.arm('AB'), null);
  check('unknown profile');

  assert.equal(mock.connect('ambiguous'), 'ready');
  assert.equal(mock.startGuide(['AB', 'BC'], 'AB'), null);
  const ambiguous = mock.arm('AB');
  const memory = shot(ambiguous, undefined, { origin: 'memory' });
  trace(memory, mock.receive(memory), 'ignored');
  const withoutId = shot(ambiguous, undefined);
  trace(withoutId, mock.receive(withoutId), 'confirmation', 'AB');
  trace(withoutId, mock.receive(withoutId), 'ignored');
  assert.equal(mock.complete('AB'), null);
  check('ambiguous profile');

  assert.equal(mock.connect('keyboard'), 'ready');
  assert.equal(mock.startGuide(['AB', 'BC'], 'AB'), null);
  const keyboard = mock.arm('AB');
  const taggedDistance = shot(keyboard, 'structured');
  trace(taggedDistance, mock.receive(taggedDistance), 'ignored');
  const keyEvent = (input, options) => {
    const result = mock.receiveKeyboard(keyboard, input, options);
    trace({ ...keyboard, text: input, ...options }, result,
      input === '۲٫۵۰۰m' && options.focused ? 'confirmation' : 'ignored',
      input === '۲٫۵۰۰m' && options.focused ? 'AB' : undefined);
    return result;
  };
  keyEvent('2500 mm', { key: 'Tab', focused: true });
  keyEvent('2500 mm', { key: 'Enter', focused: false });
  keyEvent('2500 mm', { key: 'Enter', focused: true, composing: true });
  keyEvent('2500', { key: 'Enter', focused: true });
  assert.equal(keyEvent('۲٫۵۰۰m', { key: 'Enter', focused: true }).measure.mm, 2500);
  assert.equal(mock.arm('AB').target, 'AB');
  const leaving = mock.armed;
  mock.pause();
  const later = { key: 'Enter', focused: true };
  trace({ ...leaving, text: '2500 mm', ...later }, mock.receiveKeyboard(leaving, '2500 mm', later), 'ignored');
  check('keyboard blur');
  check('keyboard terminator and unit');

  assert.ok(cases['B-noise'].cases.every(label => checks.includes(label)));
}

function guided50(trace) {
  let state = seed;
  const random = max => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state % max;
  };
  const walls = ['AB', 'BC', 'CD', 'DE', 'EF'];
  assert.equal(count % walls.length, 0);
  const mock = wallAcquisition('s50');
  const output = [], times = [];
  let previous;
  for (let round = 0; round < count / walls.length; round++) {
    const offset = random(walls.length);
    let scope = mock.startGuide(walls, walls[offset]);
    for (let step = 0; step < walls.length; step++) {
      const wall = walls[(offset + step) % walls.length];
      const index = output.length + 1, mm = index % 4 === 0 ? 2500 : 500 + random(4501);
      const event = shot(scope, 'shot-' + index, { value: String(mm) });
      assert.equal(scope.target, wall);
      const parasites = [
        { final: false }, { kind: 'area' }, { kind: 'volume' }, { origin: 'memory' },
        { generation: scope.generation - 1 }, { session: 'closed' }, { target: 'foreign' }, { event_id: '' }
      ];
      for (let i = 0, number = 2 + random(5); i < number; i++) {
        const parasite = { ...event, ...parasites[random(parasites.length)] };
        trace(parasite, mock.receive(parasite), 'ignored');
      }
      if (previous) {
        const replay = { ...previous, ...scope };
        trace(replay, mock.receive(replay), 'ignored');
      }
      const start = performance.now();
      const result = mock.receive(event);
      times.push(performance.now() - start);
      trace(event, result, 'accepted', wall);
      assert.equal(result.measure.mm, mm);
      trace(event, mock.receive(event), 'ignored');
      output.push({ index, expected: wall, actual: result.target, mm });
      scope = mock.complete(wall);
      previous = event;
    }
    assert.equal(scope, null);
  }
  assert.equal(output.length, count);
  return { output, times };
}

export function checkOrder() {
  const vertices = [
    { id: 'AB', point: [0, 0] }, { id: 'BC', point: [50, 0] },
    { id: 'CD', point: [50, 50] }, { id: 'DE', point: [40, 50] },
    { id: 'EF', point: [40, 40] }, { id: 'FA', point: [0, 40] }
  ];
  const expected = ['AB', 'BC', 'CD', 'DE', 'EF', 'FA'];
  assert.deepEqual(clockwiseWalls(vertices), expected);
  assert.deepEqual(clockwiseWalls(vertices.toReversed()), expected);
  const guide = wallAcquisition('contour');
  const targets = clockwiseWalls(vertices.toReversed());
  let token = guide.startGuide(targets, 'EF');
  const traversed = [];
  for (let i = 0; i < targets.length; i++) {
    traversed.push(token.target);
    assert.equal(guide.receive(shot(token, 'order-' + i)).status, 'accepted');
    token = guide.complete(token.target);
  }
  assert.deepEqual(traversed, ['EF', 'FA', 'AB', 'BC', 'CD', 'DE']);
}

export function replayAcquisition() {
  const events = [], checks = [];
  let scenario = '';
  const trace = (event, result, expectedStatus, expectedTarget) => {
    assert.equal(result.status, expectedStatus, scenario);
    assert.equal(result.target, expectedTarget, scenario);
    events.push({ scenario, event, expectedStatus, expectedTarget, result });
  };
  scenario = 'B-equal';
  equal(trace);
  scenario = 'B-noise';
  noise(trace, checks);
  scenario = 'B-sim50';
  const data = guided50(trace);
  checkOrder();
  return { ...data, events, checks };
}
