import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linksProbe } from '../src/links-probe.mjs';
import { makeCommercialClone } from './links-fixture.mjs';

export const readFixture = path => readFileSync(new URL('../' + path, import.meta.url));
export const fixedTime = '2026-12-22T09:30:00.000Z';
const legacyId = '40166963-e47e-497a-8da9-36bc513ecd51';
export const password = 'fictif-exp009-local';
export const env = {
  PATH: process.env.PATH, HOST: '127.0.0.1', TZ: 'UTC',
  ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot })
};

export function instrument(clone) {
  const dir = join(clone.path, 'src', 'plans-metres');
  mkdirSync(dir);
  for (const file of ['links-probe', 'units', 'geometry', 'quantities', 'fractions']) {
    writeFileSync(join(dir, file + '.mjs'), readFixture('src/' + file + '.mjs'));
  }
  for (const [source, dest] of [['EXP-008-009.sql', '009-exp009-private.sql'], ['EXP-009-revisions.sql', '010-exp009-revisions.sql']]) {
    writeFileSync(join(clone.path, 'migrations', dest), readFixture('experiments/' + source));
  }
  execFileSync('git', ['apply', fileURLToPath(new URL('../experiments/EXP-009-server.patch', import.meta.url))], { cwd: clone.path });
}

export async function makeLifecycleFixture(parent, { instrumented, browser }) {
  const clone = await makeCommercialClone(parent);
  const output = join(clone.path, 'mock-output');
  mkdirSync(output);
  if (instrumented) instrument(clone);
  const workspaceFile = join(clone.path, 'src', 'workspace.js');
  const workspaceCode = readFileSync(workspaceFile, 'utf8');
  const fictitiousDefaults = workspaceCode.replace(/name: 'MA RENOVATION', address:.*(?=\n)/,
    "name: 'Entreprise fictive EXP-009'");
  assert.notEqual(fictitiousDefaults, workspaceCode);
  writeFileSync(workspaceFile, fictitiousDefaults);
  const { workspace } = await import(pathToFileURL(workspaceFile).href + '?synthetic-defaults');
  const path = join(clone.path, 'synthetic.sqlite');
  const store = clone.openStore(path);
  const legacy = { facts: { room: 'Pièce historique fictive' }, created: '2025-01-03T11:00:00.000Z',
    id: legacyId, lines: [{ area: 2, cents: 1000, label: 'Pose historique' }] };
  store.db.prepare('INSERT INTO quotes(id,facts,snapshot,created) VALUES(?,?,?,?)')
    .run(legacyId, JSON.stringify(legacy.facts), JSON.stringify(legacy), legacy.created);
  const w = workspace(store.db);
  const { auth } = await import(pathToFileURL(join(clone.path, 'src', 'auth.js')));
  // Initialise les comptes avec le mécanisme historique, sans imprimer de mot de passe.
  w.run("INSERT INTO users(name,login,hash,role) VALUES('Init','init','disabled','Lecture')");
  const access = await auth(w);
  const logins = { Administrateur: 'poc-admin', Bureau: 'poc-bureau', Terrain: 'poc-terrain', Lecture: 'poc-lecture' };
  for (const [role, login] of Object.entries(logins)) await access.add({ role, login, name: role, password }, 'EXP-009');
  w.run("DELETE FROM users WHERE login='init'");

  const print = join(clone.path, 'fixture-print.py');
  if (browser) {
    cpSync(new URL('./lifecycle-print.py', import.meta.url), print);
    chmodSync(print, 0o755);
  } else {
    // Le rejeu Node seul couvre l'envoi transactionnel sans dépendance de rendu.
    const exporter = join(clone.path, 'src', 'exportpdf.js');
    const renderer = readFileSync(exporter, 'utf8');
    assert.match(renderer, /^export async function exportPdf\(/m);
    writeFileSync(exporter, renderer.replace('export async function exportPdf(', 'export async function nativeExportPdf(') +
      '\nexport async function exportPdf() { return Buffer.from("%PDF-1.4\\nEXP-009 transaction only\\n"); }\n');
  }
  const child = spawn(process.execPath, ['--import', new URL('./lifecycle-mocks.mjs', import.meta.url).href, 'src/server.js'], {
    cwd: clone.path, env: { ...env, PORT: '0', DB_PATH: path, RIVQO_EXP009_OUTPUT: output, ...(browser && { PDF_BROWSER: print }),
      GEMINI_API_KEY: 'synthetic', GMAIL_CLIENT_ID: 'synthetic', GMAIL_CLIENT_SECRET: 'synthetic',
      GMAIL_REFRESH_TOKEN: 'synthetic', ...(browser && process.env.RIVQO_CHROMIUM && { RIVQO_CHROMIUM: process.env.RIVQO_CHROMIUM }) }
  });
  let log = '', port;
  child.stdout.on('data', chunk => { log += chunk; port = log.match(/Rivqo · port (\d+)/)?.[1]; });
  child.stderr.on('data', chunk => { log += chunk; });
  const origin = async () => {
    for (let attempt = 0; attempt < 150 && !port && child.exitCode === null; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.ok(port, log);
    return 'http://127.0.0.1:' + port;
  };
  const p = instrumented ? linksProbe(w, { document: clone.document, uuid: clone.uuid,
    fixedTier: clone.fixedTier, carryRevisionBindings: true }) : null;
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    store.close();
    clone.close();
  };
  return { clone, w, p, logins, legacy, output, log: () => log, origin, close };
}

export async function call(origin, path, { cookie, data, raw, headers, status = 200 } = {}) {
  const post = data !== undefined || raw !== undefined;
  const response = await fetch(origin + '/api/' + path, {
    method: post ? 'POST' : 'GET',
    headers: { Connection: 'close', ...(post && { 'Content-Type': 'application/json' }),
      ...(cookie && { Cookie: cookie }), ...headers },
    body: raw ?? (post ? JSON.stringify(data) : undefined)
  }).catch(error => { throw new Error('Requête EXP-009 interrompue · ' + path, { cause: error }); });
  assert.equal(response.status, status, path + ' · ' + (await response.clone().text()).slice(0, 250));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { value: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
