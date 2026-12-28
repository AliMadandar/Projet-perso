import { randomUUID } from 'node:crypto';
import { syncInstallation, syncVisit as visitId } from './sync-store.mjs';

// Installation fictive distincte de l'atelier. A possède la visite, B n'y a pas accès.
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

async function body(req, limit = 1024) {
  if (req.headers['content-type'] !== 'application/json') throw new Error('format');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('size');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

function cookie(req) {
  return String(req.headers.cookie || '').split('; ').find(item => item.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
}

function replyCookie(value, maxAge, secure) {
  return cookieName + '=' + value + '; Path=/offline/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + (secure ? '; Secure' : '');
}

export function offlineApi({ store, shareFixture = false, fault, installation = syncInstallation,
  planBytes = 1024, secure = false, extra } = {}) {
  const sessions = new Map();
  const canVisit = owner => owner === 'A' || (shareFixture && owner === 'B');

  return async (req, res, path) => {
    if (!path.startsWith('/offline/api/')) return false;
    const route = path.slice('/offline/api/'.length);
    if (req.headers.origin && req.headers.origin !== (secure ? 'https://' : 'http://') + req.headers.host) {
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
      json(res, 200, { owner, proof, expiresAt, installation, ...(canVisit(owner) && { visitId, syncEnabled: Boolean(store) }) },
        { 'Set-Cookie': replyCookie(key, ttlMs / 1000, secure) });
      return true;
    }

    const key = cookie(req), session = sessions.get(key);
    if (!session || session.expiresAt <= Date.now() || req.headers['x-visit-session'] !== session.proof) {
      json(res, 401, { code: 'session' });
      return true;
    }
    if (route === 'logout' && req.method === 'POST') {
      sessions.delete(key);
      json(res, 200, { ok: true }, { 'Set-Cookie': replyCookie('', 0, secure) });
      return true;
    }
    if (route === 'session' && req.method === 'GET') {
      json(res, 200, { owner: session.owner, expiresAt: session.expiresAt });
      return true;
    }
    if (!canVisit(session.owner)) {
      json(res, 403, { code: 'visit' });
      return true;
    }
    if (store && route === 'rooms' && req.method === 'POST') {
      let command;
      try { command = await body(req, planBytes); } catch { json(res, 422, { code: 'INVALID_COMMAND' }); return true; }
      // La session peut avoir changé pendant la lecture du corps.
      if (sessions.get(key) !== session || session.expiresAt <= Date.now()) {
        json(res, 401, { code: 'session' });
        return true;
      }
      if (fault?.('before', command?.requestId) === 'unavailable') {
        json(res, 503, { code: 'INJECTED_UNAVAILABLE' });
        return true;
      }
      const result = store.save(session.owner, command);
      if (result.committed && fault?.('after', command?.requestId) === 'drop') res.destroy();
      else json(res, result.status, result.body);
    } else if (store && /^rooms\/P[12]$/.test(route) && req.method === 'GET') {
      json(res, 200, { room: store.getRoom(route.split('/')[1]) });
    } else if (route === 'prepared' && req.method === 'GET') {
      json(res, 200, { visitId, rooms: store ? store.listPrepared() : rooms.slice(0, 2), unprepared: ['P3'] });
    } else if (route === 'p3' && req.method === 'GET') {
      json(res, 200, { room: rooms[2] });
    } else if (extra) {
      let input;
      if (req.method === 'POST') {
        try { input = await body(req); } catch { json(res, 400, { code: 'json' }); return true; }
        if (sessions.get(key) !== session || session.expiresAt <= Date.now()) {
          json(res, 401, { code: 'session' });
          return true;
        }
      }
      const current = () => sessions.get(key) === session && session.expiresAt > Date.now();
      const result = await extra(route, req.method, input, current);
      json(res, result.status, result.body);
    } else {
      json(res, 404, { code: 'route' });
    }
    return true;
  };
}
