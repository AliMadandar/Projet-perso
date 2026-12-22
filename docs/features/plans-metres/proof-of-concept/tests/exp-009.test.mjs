import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { replayLifecycle } from './lifecycle-cases.mjs';

test('le cycle commercial préserve les métrés privés et la preuve sur les routes Rivqo', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'rivqo-exp009-'));
  try {
    await replayLifecycle(parent);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
