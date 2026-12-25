// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { lockWaitLimit, runWithLockWaitLimit, runWithoutLockWaitLimit } from './lock-wait-limit.js';

describe('the lock wait limit', () => {
  it('reaches the async work done in its scope, and nothing outside it', async () => {
    const seen = await runWithLockWaitLimit(5_000, async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return lockWaitLimit();
    });
    expect(seen).toBe(5_000);
    expect(lockWaitLimit()).toBeUndefined();
  });

  it('is the earliest one when scopes nest, unless that one has passed', () => {
    const now = Date.now();
    const nested = (outer: number, inner: number) =>
      runWithLockWaitLimit(now + outer, () => runWithLockWaitLimit(now + inner, () => lockWaitLimit()! - now));
    expect(nested(10_000, 90_000)).toBe(10_000);
    expect(nested(90_000, 10_000)).toBe(10_000);
    expect(nested(-10_000, 90_000)).toBe(90_000);
  });

  it('is left by work nobody waits for, which can open its own', () => {
    runWithLockWaitLimit(1_000, () => {
      expect(runWithoutLockWaitLimit(lockWaitLimit)).toBeUndefined();
      expect(runWithoutLockWaitLimit(() => runWithLockWaitLimit(9_000, lockWaitLimit))).toBe(9_000);
      expect(lockWaitLimit()).toBe(1_000);
    });
  });
});
