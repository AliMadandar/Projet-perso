import { MeterError, parseDistance } from './units.mjs';

export function wallAcquisition(session = crypto.randomUUID()) {
  let generation = 0, armed = null;
  const seen = new Set();

  return {
    arm(target) {
      armed = Object.freeze({ session, generation: ++generation, target });
      return armed;
    },
    cancel() {
      armed = null;
    },
    receive(event) {
      if (!armed || event?.session !== armed.session || event?.generation !== armed.generation ||
          event?.target !== armed.target) return { status: 'ignored', reason: 'target' };
      if (event.kind !== 'distance' || event.final !== true ||
          typeof event.event_id !== 'string' || !event.event_id.trim() || seen.has(event.event_id))
        return { status: 'ignored', reason: 'event' };
      let mm;
      try {
        mm = parseDistance(event.value, event.unit);
      } catch (error) {
        if (!(error instanceof MeterError)) throw error;
        return { status: 'ignored', reason: error.code };
      }
      seen.add(event.event_id);
      armed = null;
      return { status: 'accepted', target: event.target,
        measure: { mm, raw: event.value, unit: event.unit, source: 'simulated' } };
    }
  };
}
