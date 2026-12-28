export const maxPlanLength = 32000;
export function isSyncValue(field, value) {
  if (field === 'plan') return typeof value === 'string' && value.length > 0 && value.length <= maxPlanLength;
  return ['mm', 'calculation'].includes(field) && Number.isInteger(value) && value >= 1 && value <= 200000;
}

export function canonicalCommand(input) {
  const keys = ['requestId', 'installation', 'visitId', 'roomId', 'baseVersion', 'changes'];
  if (!input || Object.keys(input).length !== keys.length ||
      !keys.every(key => Object.hasOwn(input, key)) ||
      typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(input.requestId) ||
      !Number.isSafeInteger(input.baseVersion) || input.baseVersion < 1 ||
      !input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) return null;
  const fields = Object.keys(input.changes).sort();
  if (!fields.length || fields.some(field => !isSyncValue(field, input.changes[field]))) return null;
  return { requestId: input.requestId, installation: input.installation, visitId: input.visitId, roomId: input.roomId,
    baseVersion: input.baseVersion, changes: Object.fromEntries(fields.map(field => [field, input.changes[field]])) };
}

export function commandFingerprintInput(command) {
  return JSON.stringify(['/offline/api/rooms', canonicalCommand(command)]);
}
