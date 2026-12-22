import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyseStroke, projectCorners } from '../src/sketch.mjs';
import { observe, traces } from './sketch-cases.mjs';

const dataset = JSON.parse(readFileSync(new URL('../datasets/DS-04.json', import.meta.url)));
const points = id => dataset.cases.find(item => item.id === id).points_css;
const l = points('U-L');

test('le L de référence est horaire et garde six murs et un angle rentrant', () => {
  for (const path of [l, [...l].reverse()]) {
    const result = analyseStroke(path);
    assert.deepEqual(result.points, l.slice(0, -1));
    assert.equal(result.reflexCorners, 1);
    assert.equal(result.review, false);
  }
});

test('la boucle croisée et le contour trop ouvert suspendent la proposition', () => {
  const crossed = analyseStroke(points('U-loop'));
  assert.equal(crossed.reason, 'crossing');
  assert.deepEqual(crossed.raw, points('U-loop'));
  const open = l.slice(0, -1);
  assert.equal(analyseStroke(open).reason, 'open');
  assert.equal(analyseStroke(open, { close: true }).points.length, 6);
});

test('un raccord oblique près du départ propose une fermeture à vérifier', () => {
  const close = [...l.slice(0, -1), [87, 28]];
  const result = analyseStroke(close);
  assert.equal(result.status, 'proposal');
  assert.equal(result.points.length, 6);
  assert.equal(result.reflexCorners, 1);
  assert.equal(result.review, true);
  assert.equal(result.closureAdjusted, true);
  assert.deepEqual(result.raw, close);
  assert.equal(analyseStroke([...l.slice(0, -1), [100, 37]]).reason, 'open');
});

test('un petit décroché simplifié reste signalé et récupérable', () => {
  const trace = [[0,0],[150,0],[150,100],[74,100],[74,98],[72,98],[72,100],[0,100],[0,0]];
  const result = analyseStroke(trace);
  assert.equal(result.status, 'proposal');
  assert.equal(result.review, true);
  assert.equal(result.raw.length, 9);
  const repaired = projectCorners(result.detail);
  assert.equal(repaired.status, 'proposal');
  assert.equal(repaired.points.length, 8);
  assert.equal(repaired.reflexCorners, 2);
});

test('les contours en L droits ou tournés restent un L ou demandent une correction explicite', () => {
  const rows = traces(dataset);
  assert.equal(rows.length, 80);
  for (const trace of rows) {
    const result = observe(trace);
    const same = result.walls === trace.expected.walls && result.reflex === trace.expected.reflex;
    if (trace.amplitude <= 1) assert.ok(same, trace.id);
    assert.ok(same || result.review || result.status === 'correction', trace.id);
  }
});

test('scinder un mur conserve les deux parties et les angles du polygone', () => {
  const vertices = l.slice(0, -1);
  vertices.splice(1, 0, [180, 20]);
  const result = projectCorners(vertices);
  assert.deepEqual(result.points, vertices);
  assert.equal(result.reflexCorners, 1);
});
