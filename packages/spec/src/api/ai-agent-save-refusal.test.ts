// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's refusal to save or publish a customer-built agent for its plan.
 *
 * Imported through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AiAgentBackgroundRefusalReasonSchema,
  AiAgentSaveRefusalErrorSchema,
  AiAgentSaveRefusalReasonSchema,
} from './index';

describe('AiAgentSaveRefusalErrorSchema', () => {
  it('parses a plan refusal: 403 PERMISSION_DENIED with a named reason', () => {
    const r = AiAgentSaveRefusalErrorSchema.safeParse({
      code: 'PERMISSION_DENIED',
      message: 'Customer agents are not on the Free plan.',
      httpStatus: 403,
      details: { reason: 'free_plan' },
    });
    expect(r.success).toBe(true);
  });

  it('refuses a reason outside the list, a missing reason and another code', () => {
    const base = { code: 'PERMISSION_DENIED', message: 'x', httpStatus: 403 } as const;
    expect(AiAgentSaveRefusalErrorSchema.safeParse({ ...base, details: { reason: 'quota' } }).success).toBe(false);
    expect(AiAgentSaveRefusalErrorSchema.safeParse({ ...base, details: {} }).success).toBe(false);
    expect(AiAgentSaveRefusalErrorSchema.safeParse(base).success).toBe(false);
    expect(
      AiAgentSaveRefusalErrorSchema.safeParse({ ...base, code: 'RESOURCE_CONFLICT', httpStatus: 409, details: { reason: 'free_plan' } }).success,
    ).toBe(false);
  });

  it('names one reason, the plan, spelled as the background switch spells it', () => {
    expect(AiAgentSaveRefusalReasonSchema.options).toEqual(['free_plan']);
    expect(AiAgentBackgroundRefusalReasonSchema.options).toContain('free_plan');
  });

  it('refuses a status other than 403', () => {
    expect(
      AiAgentSaveRefusalErrorSchema.safeParse({ code: 'PERMISSION_DENIED', message: 'x', httpStatus: 409, details: { reason: 'free_plan' } }).success,
    ).toBe(false);
  });
});
