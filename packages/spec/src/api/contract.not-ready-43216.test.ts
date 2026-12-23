// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ApiErrorSchema } from './contract.zod';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 } as const;

describe('ApiErrorSchema: the retry fields of an environment that is still starting', () => {
  it('keeps the three fields through a parse', () => {
    const parsed = ApiErrorSchema.parse({ code: 'SERVICE_UNAVAILABLE', message: 'm', httpStatus: 503, ...RETRY });
    expect(parsed).toMatchObject(RETRY);
  });

  it('fills in nothing when the server sent none', () => {
    const parsed = ApiErrorSchema.parse({ code: 'SERVICE_UNAVAILABLE', message: 'm' });
    expect(Object.keys(parsed).sort()).toEqual(['code', 'message']);
  });

  it.each([0, -1, 1.5, '15'])('refuses the wait %s: whole seconds above zero, as the header takes', (retryAfterSeconds) => {
    expect(ApiErrorSchema.safeParse({ code: 'SERVICE_UNAVAILABLE', message: 'm', retryAfterSeconds }).success).toBe(false);
  });

  it('refuses a strategy outside the closed list', () => {
    expect(ApiErrorSchema.safeParse({ code: 'SERVICE_UNAVAILABLE', message: 'm', retryStrategy: 'soon' }).success).toBe(false);
  });
});
