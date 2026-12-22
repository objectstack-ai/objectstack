// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40269] The pass's own contract, one rule per case. What a stamped key
// then does on a real engine is `signing-key-rotation.test.ts`.

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  backfillSigningKeyExpiry,
  SIGNING_KEY_GRACE_PERIOD_SECONDS,
  SIGNING_KEY_ROTATION_INTERVAL_SECONDS,
  type SigningKeyExpiryEngine,
} from './signing-key-expiry-backfill.js';
import { SIGNING_KEY_CACHE_TTL_MS } from './signing-key-read-cache.js';

const NOW = Date.parse('2027-01-01T00:00:00.000Z');
const STAMP = new Date(NOW + SIGNING_KEY_ROTATION_INTERVAL_SECONDS * 1000).toISOString();

const consoleSpies = () => ({
  info: vi.spyOn(console, 'info').mockImplementation(() => {}),
  error: vi.spyOn(console, 'error').mockImplementation(() => {}),
});
afterEach(() => { vi.restoreAllMocks(); });

function failingEngine(overrides: Partial<SigningKeyExpiryEngine>): SigningKeyExpiryEngine {
  return {
    find: async () => [{ id: 'k1', expires_at: null }],
    update: async () => ({}),
    ...overrides,
  };
}

describe('[#40269] backfillSigningKeyExpiry', () => {
  it('pins the ruled values: 90 days, and an overlap no shorter than the keyring cache bound', () => {
    expect(SIGNING_KEY_ROTATION_INTERVAL_SECONDS).toBe(7_776_000);
    expect(SIGNING_KEY_GRACE_PERIOD_SECONDS).toBe(2_592_000);
    expect(SIGNING_KEY_GRACE_PERIOD_SECONDS * 1000).toBeGreaterThanOrEqual(SIGNING_KEY_CACHE_TTL_MS);
  });

  it('a refused write is reported at error with its cause, and does not throw', async () => {
    const log = consoleSpies();
    const cause = new Error('write refused');
    const update = vi.fn(async () => { throw cause; });
    const outcome = await backfillSigningKeyExpiry({ engine: failingEngine({ update }), now: NOW });
    expect(outcome).toEqual({ stamped: 0, failed: 1, read: true });
    expect(update).toHaveBeenCalledWith('sys_jwks', { id: 'k1', expires_at: STAMP }, expect.anything());
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]).toContain(cause);
    expect(log.info).not.toHaveBeenCalled();
  });

  it('a read that failed is reported at error, never taken for an empty keyring', async () => {
    const log = consoleSpies();
    const outcome = await backfillSigningKeyExpiry({
      engine: failingEngine({ find: async () => { throw new Error('connection lost'); } }), now: NOW,
    });
    expect(outcome).toEqual({ stamped: 0, failed: 0, read: false });
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a keyring that was never created, and no engine at all, hold no key: nothing is reported', async () => {
    const log = consoleSpies();
    const missing = async () => { throw Object.assign(new Error('no such table: sys_jwks'), { code: 'SQLITE_ERROR' }); };
    const none = { stamped: 0, failed: 0, read: true };
    expect(await backfillSigningKeyExpiry({ engine: failingEngine({ find: missing }) })).toEqual(none);
    expect(await backfillSigningKeyExpiry({ engine: undefined })).toEqual(none);
    expect(log.error).not.toHaveBeenCalled();
  });
});
