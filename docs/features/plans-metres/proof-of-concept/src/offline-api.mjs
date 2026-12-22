import { randomUUID } from 'node:crypto';

// Installation fictive distincte de l'atelier. A possède la visite, B n'y a pas accès.
const installation = 'rivqo-poc-fiction';
const visitId = 'visite-essai';
const ttlMs = 30 * 60 * 1000;
const cookieName = 'rivqo_poc_offline';
const rooms = [
  { id: 'P1', version: 3, mm: null, calculation: null },
  { id: 'P2', version: 3, mm: null, calculation: null },
  { id: 'P3', version: 1, mm: 4200, calculation: null }
];

function json(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(data));
}

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw new Error('format');
  let payload = '';
  for await (const chunk of req) {
    payload += chunk.toString('utf8');
    if (payload.length > 1024) throw new Error('size');
  }
  return JSON.parse(payload);
}

function cookie(req) {
  return String(req.headers.cookie || '').split('; ').find(item => item.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
}

function replyCookie(value, maxAge) {
  return cookieName + '=' + value + '; Path=/offline/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge;
}

export function offlineApi() {
  const sessions = new Map();

  return async (req, res, path) => {
    if (!path.startsWith('/offline/api/')) return false;
    const route = path.slice('/offline/api/'.length);
    if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
      json(res, 403, { code: 'origin' });
      return true;
    }
    if (route === 'login' && req.method === 'POST') {
      let credentials;
      try { credentials = await body(req); } catch { json(res, 400, { code: 'json' }); return true; }
      const owner = credentials?.account;
      if (!['A', 'B'].includes(owner) || credentials.pin !== 'test-' + owner) {
        json(res, 401, { code: 'login' });
        return true;
      }
      const now = Date.now();
      for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
      sessions.delete(cookie(req));
      const key = randomUUID(), proof = randomUUID(), expiresAt = now + ttlMs;
      sessions.set(key, { owner, proof, expiresAt });
      json(res, 200, { owner, proof, expiresAt, installation, ...(owner === 'A' && { visitId }) },
        { 'Set-Cookie': replyCookie(key, ttlMs / 1000) });
      return true;
    }

    const key = cookie(req), session = sessions.get(key);
    if (!session || session.expiresAt <= Date.now() || req.headers['x-visit-session'] !== session.proof) {
      json(res, 401, { code: 'session' });
      return true;
    }
    if (route === 'logout' && req.method === 'POST') {
      sessions.delete(key);
      json(res, 200, { ok: true }, { 'Set-Cookie': replyCookie('', 0) });
      return true;
    }
    if (route === 'session' && req.method === 'GET') {
      json(res, 200, { owner: session.owner, expiresAt: session.expiresAt });
      return true;
    }
    if (session.owner !== 'A') {
      json(res, 403, { code: 'visit' });
      return true;
    }
    if (route === 'prepared' && req.method === 'GET') {
      json(res, 200, { visitId, rooms: rooms.slice(0, 2), unprepared: ['P3'] });
    } else if (route === 'p3' && req.method === 'GET') {
      json(res, 200, { room: rooms[2] });
    } else {
      json(res, 404, { code: 'route' });
    }
    return true;
  };
}
