// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#30239 — the labels a refused restore names. Whether a restore is
 * offered is the core's answer, pinned beside it
 * (`packages/core/src/actions/__tests__/recycleBinRestore.test.ts`).
 */
import { describe, it, expect } from 'vitest';
import { recycleBinRestoreOf as fromCore } from '@object-ui/core';
import { recycleBinRestoreOf, recycleBinRefusalLabelsOf } from '../recycleBinRestore';

it('the console hosts read the core\'s own answer, not a copy', () => {
  expect(recycleBinRestoreOf).toBe(fromCore);
});

describe('recycleBinRefusalLabelsOf (objectstack#30239)', () => {
  it('names a field of the deleted object by its label, and nothing else', () => {
    const labels = recycleBinRefusalLabelsOf('crm_lead', { fields: { email: { label: 'Email' } } });
    expect(labels.fieldLabel!('crm_lead', 'email')).toBe('Email');
    expect(labels.fieldLabel!('crm_lead', 'phone')).toBeUndefined();
    expect(labels.fieldLabel!('crm_account', 'email')).toBeUndefined();
  });
});
