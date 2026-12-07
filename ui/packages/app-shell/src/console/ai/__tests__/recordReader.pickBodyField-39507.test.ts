// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39507 — the body reader draws the field a context pack declares
 * as `body.field` (ADR-0160 D1), the field the citation was verified against,
 * before any other long-text field of the record.
 */

import { describe, expect, it } from 'vitest';
import { declaredBodyFields, pickBodyField } from '../recordReader';

const SCHEMA = {
  fields: {
    summary: { type: 'markdown', label: 'Summary' },
    notes: { type: 'textarea', label: 'Notes' },
    content: { type: 'markdown', label: 'Content' },
  },
};
const RECORD = {
  summary: 'A short summary that also says: no ladder may stand on a pallet.',
  notes: 'Internal notes.',
  content: 'Article 10. No ladder may stand on a pallet. Article 11. Hard hats on site.',
};

describe('objectstack#39507 — pickBodyField', () => {
  it('prefers the declared body field over an earlier long-text field; CONTROL: with no pack, the first markdown field', () => {
    expect(pickBodyField(SCHEMA, RECORD, undefined, ['content'])?.name).toBe('content');
    expect(pickBodyField(SCHEMA, RECORD, 'no ladder may stand on a pallet', ['content'])?.name).toBe('content');
    expect(pickBodyField(SCHEMA, RECORD, undefined)?.name).toBe('summary');
  });

  it('a declared body that does not hold the quote yields to a field that does', () => {
    expect(pickBodyField(SCHEMA, RECORD, 'Hard hats on site', ['summary'])?.name).toBe('content');
  });

  it('the citation\'s own pack comes first among the packs declaring a body for the object', () => {
    const packs = [
      { name: 'policy_summary', object: 'policy', body: { field: 'summary' } },
      { name: 'policy_document', object: 'policy', body: { field: 'content' } },
      { name: 'other', object: 'account', body: { field: 'notes' } },
    ];
    expect(declaredBodyFields(packs, 'policy', 'com.acme-policy_document')).toEqual(['content', 'summary']);
    expect(pickBodyField(SCHEMA, RECORD, undefined, declaredBodyFields(packs, 'policy', 'policy_document'))?.name).toBe('content');
  });
});
