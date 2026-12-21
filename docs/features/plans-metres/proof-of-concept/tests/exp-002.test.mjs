import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases } from './topology-cases.mjs';

const dataset = JSON.parse(readFileSync(new URL('../datasets/DS-02.json', import.meta.url)));
for (const { id, expected, actual } of cases(dataset)) {
  test(id, () => assert.deepEqual(actual, expected));
}
