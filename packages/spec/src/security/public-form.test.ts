// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { isPublicFormServedField, PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES } from './public-form';

/**
 * objectstack#39422 — the one rule a public form's address serves fields by:
 * `GET /forms/:slug` strips by it, and Studio's form editor tells the author by it.
 */
describe('isPublicFormServedField', () => {
  it('serves a field a visitor can fill in', () => {
    expect(isPublicFormServedField('subject', { type: 'text' })).toBe(true);
    expect(isPublicFormServedField('email', { type: 'email' })).toBe(true);
    // A field the object does not define (a form naming a stale field) is judged by name alone.
    expect(isPublicFormServedField('subject', undefined)).toBe(true);
  });

  it('never serves a lookup, master-detail or user field', () => {
    expect([...PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES].sort()).toEqual(['lookup', 'master_detail', 'user']);
    for (const type of ['lookup', 'master_detail', 'user']) expect(isPublicFormServedField('handler', { type })).toBe(false);
  });

  it('never serves a server-managed column, whatever its type', () => {
    expect(isPublicFormServedField('owner_id', { type: 'text' })).toBe(false);
    expect(isPublicFormServedField('queue', { type: 'text' })).toBe(false);
    expect(isPublicFormServedField('created_at', undefined)).toBe(false);
  });
});
