// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45653] Which inbound request the running code belongs to. What the scope
 * holds is covered in `resolve-authz-context.request-grants-memo.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { currentInboundRequest, withRequestGrantRows } from './request-grant-rows.js';

describe('the inbound request the running code belongs to (#45653)', () => {
  it('is one object for the whole request, with the time it arrived, and another for the next', async () => {
    const seen = () => withRequestGrantRows(async () => {
      const first = currentInboundRequest();
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(currentInboundRequest()).toBe(first);
      return first!;
    });
    const before = performance.now();
    const [one, other] = await Promise.all([seen(), seen()]);
    expect(one).not.toBe(other);
    expect(one.arrivedAt).toBeGreaterThanOrEqual(before);
    expect(one.arrivedAt).toBeLessThanOrEqual(performance.now());
  });

  it('is the outer one inside a request served in process', async () => {
    await withRequestGrantRows(async () => {
      const outer = currentInboundRequest();
      expect(outer).toBeDefined();
      expect(await withRequestGrantRows(async () => currentInboundRequest())).toBe(outer);
      expect(currentInboundRequest()).toBe(outer);
    });
  });

  it('is nothing outside a request, and nothing for work a request leaves behind', async () => {
    expect(currentInboundRequest()).toBeUndefined();
    let leftBehind!: Promise<unknown>;
    await withRequestGrantRows(async () => {
      leftBehind = new Promise((resolve) => setTimeout(() => resolve(currentInboundRequest()), 5));
    });
    expect(await leftBehind).toBeUndefined();
  });
});
