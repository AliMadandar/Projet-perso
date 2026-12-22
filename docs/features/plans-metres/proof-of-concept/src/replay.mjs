import { commandFingerprintInput } from './sync-contract.mjs';

async function verifyHash(command, receipt) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(commandFingerprintInput(command)));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (receipt?.hash !== hash) throw Object.assign(new Error('receipt'), { code: 'receipt' });
}

export async function replay({ store, send, current }) {
  const { token, retryAt } = await store.acquireLease();
  if (!token) return { retryAt };
  let acknowledged = 0;
  try {
    while (current()) {
      const next = await store.nextCommand(token);
      if (!next.command || !current()) return { acknowledged, retryAt: next.retryAt };
      const { command } = next;
      try {
        const receipt = await send(command);
        if (!current()) return { acknowledged };
        await verifyHash(command, receipt);
        if (!current()) return { acknowledged };
        await store.acknowledge(token, command, receipt);
        acknowledged++;
      } catch (error) {
        if (!current()) return { acknowledged };
        if ([401, 403].includes(error.status)) throw error;
        if (error.status === 409 || error.status === 422) {
          const code = error.status === 422 ? 'INVALID_COMMAND' :
            error.code === 'ROOM_VERSION' ? 'ROOM_VERSION' : 'REQUEST_REUSED';
          await store.suspend(token, command, { code, currentVersion: error.currentVersion });
        } else if (error.status >= 500 || error instanceof TypeError || error instanceof SyntaxError ||
            ['AbortError', 'TimeoutError'].includes(error.name) || error.code === 'receipt') {
          await store.defer(token, command);
        } else {
          throw error;
        }
      }
    }
    return { acknowledged };
  } finally {
    try { await store.releaseLease(token); } catch (error) {
      if (current()) throw error;
      // Une fermeture invalide le magasin. Le bail expirera.
    }
  }
}
