// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
import { beforeAll, expect, it } from 'vitest';
import { getHooks } from 'vitest/suite';
import { SHARED_TEST_LIMITS } from '../../../../../../vitest.preset.mjs';

beforeAll(() => {});

it('fast case runs under the shared limits', (ctx) => {
  expect(ctx.task.timeout).toBe(SHARED_TEST_LIMITS.testTimeout);
  // The number `@vitest/runner` resolved for the hook above, stamped on it.
  const [hook] = getHooks(ctx.task.file).beforeAll as unknown as Record<symbol, unknown>[];
  expect(hook[Symbol.for('VITEST_CLEANUP_TIMEOUT')]).toBe(SHARED_TEST_LIMITS.hookTimeout);
});

it('slow case outlives the 5 s vitest allows by itself', async () => {
  await new Promise((resolve) => setTimeout(resolve, 5_300));
});
