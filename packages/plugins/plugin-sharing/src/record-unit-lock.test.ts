// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0172 D2] How long the write of a rule waits for the lock of its object, and what the caller hears. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { HookBodySchema } from '@objectstack/spec/data';
import { ruleWriteWaitMs, takeObjectLock, UPDATE_WAIT_MS } from './record-unit-lock.js';

describe('[ADR-0172 D2] the wait of a rule write', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('is longer than one run of a script body, by its own limit and by every limit in force', () => {
    const body = (timeoutMs: number) => HookBodySchema.safeParse({ language: 'js', source: 'return 1;', capabilities: [], timeoutMs }).success;
    expect([body(30_000), body(30_001)]).toEqual([true, false]);
    expect(ruleWriteWaitMs()).toBe(60_000);
    for (const name of ['OS_SANDBOX_HOOK_TIMEOUT_MS', 'OS_SANDBOX_ACTION_TIMEOUT_MS', 'OS_SANDBOX_WALL_CEILING_MS']) {
      vi.stubEnv(name, '90000');
      expect(ruleWriteWaitMs()).toBe(120_000);
      // A lower limit does not shorten it: a body may still ask for its own.
      vi.stubEnv(name, '1000');
      expect(ruleWriteWaitMs()).toBe(60_000);
      vi.unstubAllEnvs();
    }
    expect(UPDATE_WAIT_MS).toBeLessThan(ruleWriteWaitMs());
  });
});

describe('[ADR-0172 D2] the answer of the lock', () => {
  const ask = (answer: unknown) => takeObjectLock(
    { getDriverForObject: () => ({ name: 'main', objectLockFor: () => async () => answer }) } as never,
    'deal', {} as never, { mode: 'shared', waitMs: 0, write: `The update of 'deal'` },
  );

  it('had, not needed and not had', async () => {
    expect(await ask({ lock: 'held', isolationLevel: 'read_committed' })).toBe(true);
    expect(await ask({ lock: 'not-needed' })).toBe(true);
    expect(await ask({ lock: 'not-had' })).toBe(false);
  });

  it.each(['repeatable_read', 'snapshot', 'serializable'])('above read committed (%s) the write is refused in words its caller can act on', async (isolationLevel) => {
    await expect(ask({ lock: 'held', isolationLevel })).rejects.toMatchObject({
      code: 'ERR_TRANSACTION_UNSUPPORTED',
      message: expect.stringMatching(/The update of 'deal' was refused and nothing of it is stored.*Send it in a transaction at read committed/s),
    });
  });
});
