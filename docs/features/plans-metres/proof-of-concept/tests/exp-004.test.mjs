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

test('commencer au milieu d’un mur du L conserve six murs dans les deux sens', () => {
  const start = l[0].map((value, axis) => (value + l[1][axis]) / 2);
  const stroke = [start, ...l.slice(1), start];
  for (const path of [stroke, [...stroke].reverse()]) {
    const result = analyseStroke(path);
    assert.equal(result.status, 'proposal');
    assert.equal(result.points.length, 6);
    assert.equal(result.reflexCorners, 1);
    for (const corner of l.slice(0, -1)) assert.ok(result.points.some(p => p[0] === corner[0] && p[1] === corner[1]));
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

test('un dépassement au point de départ se ferme après vérification', () => {
  const trace = [[62,40],[250,40],[250,179],[21,179],[21,95],[62,95],[68,47],[68,35]];
  const result = analyseStroke(trace);
  assert.equal(result.status, 'proposal');
  assert.equal(result.points.length, 6);
  assert.equal(result.reflexCorners, 1);
  assert.equal(result.closureAdjusted, true);
  assert.equal(result.review, true);
  assert.deepEqual(result.raw, trace);
});

test('un vrai croisement reste localisé et laisse des sommets corrigibles', () => {
  const result = analyseStroke([[0,0],[40,40],[0,40],[40,0],[0,0]]);
  assert.equal(result.reason, 'crossing');
  assert.deepEqual(result.crossing, [20, 20]);
  assert.equal(result.corners.length, 4);
  assert.equal(result.review, true);
});

test('les ondulations alignées ne deviennent pas des murs supplémentaires en main levée', () => {
  const trace = [[62,38],[120,35],[183,39],[244,36],[248,94],[244,174],
    [162,179],[101,173],[23,176],[20,121],[24,89],[61,92],[60,66],[64,44]];
  const result = analyseStroke(trace);
  assert.equal(result.status, 'proposal');
  assert.equal(result.points.length, 6);
  assert.equal(result.reflexCorners, 1);
  assert.equal(result.review, true);
});

test('un tracé trop court reste ouvert jusqu’au choix explicite de relier ses extrémités', () => {
  const trace = [[62,36],[245,36],[245,170],[24,170],[24,92],[62,92],[63,60]];
  assert.equal(analyseStroke(trace).reason, 'open');
  const closed = analyseStroke(trace, { close: true });
  assert.equal(closed.points.length, 6);
  assert.equal(closed.status, 'proposal');
  assert.equal(closed.review, true);
});
