import { MeterError, parseDistance } from './units.mjs';

export const acquisitionProfiles = Object.freeze({
  reliable: Object.freeze({ guided: true, finalIdentity: true, transport: 'simulated' }),
  ambiguous: Object.freeze({ guided: false, finalIdentity: false, transport: 'simulated' }),
  keyboard: Object.freeze({ guided: false, finalIdentity: false, transport: 'keyboard' })
});

const ignored = reason => ({ status: 'ignored', reason });

export function clockwiseWalls(vertices) {
  const doubledArea = vertices.reduce((area, { point: [x, y] }, index) => {
    const [nextX, nextY] = vertices[(index + 1) % vertices.length].point;
    return area + x * nextY - y * nextX;
  }, 0);
  const ids = vertices.map(vertex => vertex.id);
  // Les coordonnées d’écran augmentent vers le bas.
  return doubledArea < 0 ? ids.reverse() : ids;
}

export function wallAcquisition(initialSession = crypto.randomUUID()) {
  let session = initialSession, reconnects = 0, generation = 0;
  let armed = null, guide = null, delivered = null, connection = 'ready';
  let profile = acquisitionProfiles.reliable;
  const seen = new Set();

  function disarm() {
    armed = null;
    delivered = null;
  }

  function cancel() {
    disarm();
    guide = null;
  }

  function pause() {
    disarm();
    if (guide) guide.paused = true;
  }

  function connect(name, permission = true) {
    pause();
    const next = Object.hasOwn(acquisitionProfiles, name) ? acquisitionProfiles[name] : null;
    if (next !== profile) guide = null;
    profile = next;
    session = initialSession + ':' + (++reconnects);
    seen.clear();
    connection = permission !== true ? 'denied' : profile ? 'ready' : 'unsupported';
    return connection;
  }

  function armTarget(target) {
    if (connection !== 'ready' || typeof target !== 'string' || !target) return null;
    delivered = null;
    armed = Object.freeze({ session, generation: ++generation, target });
    return armed;
  }

  function startGuide(walls, start) {
    if (connection !== 'ready' || !profile.guided || !Array.isArray(walls) ||
        walls.some(wall => typeof wall !== 'string' || !wall) || new Set(walls).size !== walls.length) return null;
    const index = walls.indexOf(start);
    if (index < 0) return null;
    guide = { walls: [...walls.slice(index), ...walls.slice(0, index)], index: 0, paused: false, last: null };
    return armTarget(start);
  }

  function advance() {
    guide.index++;
    if (guide.index === guide.walls.length) {
      // La dernière prise reste annulable tant qu’aucun nouveau mode n’est lancé.
      disarm();
      return null;
    }
    return armTarget(guide.walls[guide.index]);
  }

  function receive(event) {
    if (!matches(event)) return ignored('target');
    if (profile.transport === 'keyboard' || event.kind !== 'distance' || event.final !== true ||
        event.origin === 'memory') return ignored('event');
    const eventId = event.event_id;
    if (profile.finalIdentity && (typeof eventId !== 'string' || !eventId.trim() || seen.has(eventId)))
      return ignored('event');
    return measure(event.value, event.unit, 'simulated', eventId);
  }

  function matches(event) {
    return connection === 'ready' && armed && event?.session === armed.session &&
      event.generation === armed.generation && event.target === armed.target;
  }

  function measure(raw, unit, source, eventId) {
    let mm;
    try {
      mm = parseDistance(raw, unit);
    } catch (error) {
      if (!(error instanceof MeterError)) throw error;
      return ignored(error.code);
    }
    if (profile.finalIdentity) seen.add(eventId);
    const target = armed.target;
    disarm();
    if (guide) delivered = target;
    return { status: profile.finalIdentity ? 'accepted' : 'confirmation', target, measure: { mm, raw, unit, source } };
  }

  return {
    get armed() { return armed; },
    get connection() { return connection; },
    get profile() { return profile; },
    get guide() {
      if (!guide) return null;
      return { target: guide.walls[guide.index] ?? null, paused: guide.paused,
        last: guide.last === null ? null : guide.walls[guide.last] };
    },
    connect,
    disconnect() { pause(); connection = 'disconnected'; },
    arm(target) {
      if (guide?.walls[guide.index]) return null;
      cancel();
      return armTarget(target);
    },
    cancel,
    pause,
    startGuide,
    resume() {
      if (!guide?.paused || connection !== 'ready') return null;
      guide.paused = false;
      return armTarget(guide.walls[guide.index]);
    },
    complete(target) {
      if (!guide || guide.paused || delivered !== target || guide.walls[guide.index] !== target) return null;
      guide.last = guide.index;
      return advance();
    },
    skip() {
      if (!guide || guide.paused || !armed) return null;
      return advance();
    },
    rewind(target) {
      if (!guide || guide.last === null || guide.walls[guide.last] !== target) return false;
      guide.index = guide.last;
      guide.last = null;
      pause();
      return true;
    },
    receive,
    receiveKeyboard(scope, text, { focused, key, composing = false }) {
      if (!matches(scope) || profile.transport !== 'keyboard' || focused !== true || key !== 'Enter' || composing)
        return ignored('keyboard');
      const parts = typeof text === 'string' && text.trim().match(/^(\S+?)\s*(mm|cm|m)$/u);
      return parts ? measure(parts[1], parts[2], 'keyboard') : ignored('unit');
    }
  };
}
