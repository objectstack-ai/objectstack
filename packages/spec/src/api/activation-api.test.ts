// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ActivationRequestSchema } from './activation-api.zod';

/**
 * The activation switch body states its direction: `enabled` is required, and
 * the body is closed. The runtime's shared reader (`readActivationBody`,
 * `@objectstack/runtime`) is pinned to accept exactly this set.
 */
describe('ActivationRequestSchema', () => {
  it.each([true, false])('accepts { enabled: %s }', (enabled) => {
    expect(ActivationRequestSchema.safeParse({ enabled }).success).toBe(true);
  });

  it.each([
    ['an empty object', {}],
    ['`enabled` explicitly undefined', { enabled: undefined }],
  ])('refuses %s, on `enabled`', (_label, body) => {
    const parsed = ActivationRequestSchema.safeParse(body);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['enabled']);
  });

  it.each([
    ['no body', undefined],
    ['a null body', null],
    ['an array', [true]],
  ])('refuses %s', (_label, body) => {
    expect(ActivationRequestSchema.safeParse(body).success).toBe(false);
  });

  it('refuses a non-boolean `enabled`', () => {
    expect(ActivationRequestSchema.safeParse({ enabled: 'false' }).success).toBe(false);
  });

  it('refuses an undeclared key, even beside a valid `enabled`', () => {
    expect(ActivationRequestSchema.safeParse({ enable: false }).success).toBe(false);
    expect(ActivationRequestSchema.safeParse({ enabled: true, reason: 'x' }).success).toBe(false);
  });

  it('declares exactly one member', () => {
    expect(Object.keys(ActivationRequestSchema.shape)).toEqual(['enabled']);
  });
});
