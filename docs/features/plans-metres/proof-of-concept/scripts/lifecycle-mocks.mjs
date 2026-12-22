import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.env.RIVQO_EXP009_OUTPUT;
const now = Date.parse('2026-12-22T09:30:00.000Z');
const DateImpl = Date;
globalThis.Date = class extends DateImpl {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};

let mail = 0, ai = 0;
const record = (service, payload) => {
  appendFileSync(join(out, 'calls.jsonl'), JSON.stringify({ service, payload }) + '\n');
};
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.href === 'https://oauth2.googleapis.com/token') {
    record('oauth', null);
    return Response.json({ access_token: 'synthetic-access' });
  }
  if (url.href === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
    const message = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString('utf8');
    const parts = [...message.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]+?)\r\n--atelier-/g)]
      .map(([, part]) => Buffer.from(part, 'base64'));
    if (parts.length !== 2 || parts[1].subarray(0, 5).toString() !== '%PDF-') throw Error('MIME fictif invalide');
    writeFileSync(join(out, 'attachment-' + (++mail) + '.pdf'), parts[1]);
    record('gmail', { subject: Buffer.from(message.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString(),
      message: parts[0].toString() });
    return Response.json({ id: 'synthetic-message-' + mail });
  }
  if (url.origin === 'https://generativelanguage.googleapis.com' && url.pathname.endsWith(':generateContent')) {
    record('gemini', { call: ++ai, request: JSON.parse(options.body) });
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"action":"help"}' }] } }] });
  }
  record('unexpected', url.origin);
  throw Error('Accès réseau externe interdit dans cette expérience.');
};
