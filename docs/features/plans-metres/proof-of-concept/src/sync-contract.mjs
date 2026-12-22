export function canonicalCommand(input) {
  const keys = ['requestId', 'installation', 'visitId', 'roomId', 'baseVersion', 'changes'];
  if (!input || Object.keys(input).length !== keys.length ||
      !keys.every(key => Object.hasOwn(input, key)) ||
      typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(input.requestId) ||
      !Number.isSafeInteger(input.baseVersion) || input.baseVersion < 1 ||
      !input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) return null;
  const fields = Object.keys(input.changes).sort();
  if (!fields.length || fields.some(field => !['mm', 'calculation'].includes(field) ||
      !Number.isInteger(input.changes[field]) || input.changes[field] < 1 || input.changes[field] > 200000)) return null;
  return { requestId: input.requestId, installation: input.installation, visitId: input.visitId, roomId: input.roomId,
    baseVersion: input.baseVersion, changes: Object.fromEntries(fields.map(field => [field, input.changes[field]])) };
}

export function commandFingerprintInput(command) {
  return JSON.stringify(['/offline/api/rooms', canonicalCommand(command)]);
}
