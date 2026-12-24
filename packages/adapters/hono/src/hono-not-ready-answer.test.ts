// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';

const dispatch = vi.fn();
vi.mock('@objectstack/runtime', () => ({
  HttpDispatcher: function HttpDispatcher() {
    return { getDiscoveryInfo: () => ({ version: '1.0', routes: {} }), handleAuth: vi.fn(), dispatch };
  },
}));

import { createHonoApp } from './index';

describe('a starting environment thrown out of dispatch()', () => {
  it('answers 503 with the retry fields and Retry-After', async () => {
    dispatch.mockRejectedValueOnce(Object.assign(new Error('starting'), { statusCode: 503, retryAfterSeconds: 15 }));
    const app = createHonoApp({ kernel: { name: 'test-kernel' } as any, prefix: '/api/v1', cors: false });
    const res = await app.request('http://localhost/api/v1/data/task');
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('15');
    expect(((await res.json()) as any).error).toMatchObject({
      code: 'SERVICE_UNAVAILABLE', retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15,
    });
  });
});
