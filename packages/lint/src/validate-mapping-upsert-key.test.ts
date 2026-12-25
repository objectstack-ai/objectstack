// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { MAPPING_UPSERT_KEY_UNMATCHABLE, validateMappingUpsertKeys } from './validate-mapping-upsert-key.js';
import { explainRule } from './rule-explanations.js';

// [#45166] The author-time half of the import door's refusal of a match key no
// row can carry. The door's half is `import-unmatchable-key-45166.test.ts` in
// `@objectstack/rest`.

const contact = {
  name: 'crm_contact',
  fields: {
    full_name: { type: 'text' },
    email: { type: 'email' },
    topics: { type: 'multiselect' },
    accounts: { type: 'lookup', reference: 'crm_account', multiple: true },
    account: { type: 'lookup', reference: 'crm_account' },
    mailing_address: { type: 'address' },
  },
};
const all = ['full_name', 'email', 'topics', 'accounts', 'account', 'mailing_address.street'];
const judge = (upsertKey: unknown, over: Record<string, unknown> = {}, stack: Record<string, unknown> = {}) =>
  validateMappingUpsertKeys({
    objects: [contact],
    mappings: [{
      name: 'contact_import', targetObject: 'crm_contact', mode: 'upsert', upsertKey,
      fieldMapping: all.map((target) => ({ source: target, target })), ...over,
    }],
    ...stack,
  });

describe('validateMappingUpsertKeys', () => {
  it('is silent on a key the mapping writes: a field, a single lookup, two fields, a constant, a list of targets', () => {
    expect(judge(['email'])).toEqual([]);
    expect(judge(['account'])).toEqual([]);
    expect(judge(['email', 'full_name'], { mode: 'update' })).toEqual([]);
    expect(judge(['email'], { fieldMapping: [{ source: 'x', target: 'email', transform: 'constant', params: { value: 'a@b.c' } }] })).toEqual([]);
    expect(judge(['email'], { fieldMapping: [{ source: 'x', target: ['full_name', 'email'], transform: 'split' }] })).toEqual([]);
  });

  it('reports each key once, one sentence each, located at the name', () => {
    const findings = judge(['emial', 'topics', 'accounts', 'mailing_address.street', 'id', 'email']);
    expect(findings.map((f) => [f.path, f.message])).toEqual([
      ['mappings[0].upsertKey[0]', 'upsertKey "emial" names no field of "crm_contact", so the import endpoint refuses this mapping '
        + '(INVALID_REQUEST). Did you mean "email"?'],
      ['mappings[0].upsertKey[1]', 'upsertKey "topics" holds a list or a structured value, so no record can be matched by it and the '
        + 'import endpoint refuses this mapping (INVALID_REQUEST).'],
      ['mappings[0].upsertKey[2]', 'upsertKey "accounts" holds a list or a structured value, so no record can be matched by it and the '
        + 'import endpoint refuses this mapping (INVALID_REQUEST).'],
      ['mappings[0].upsertKey[3]', 'upsertKey "mailing_address.street" is a part of the structured value "mailing_address", so no record can '
        + 'be matched by it and the import endpoint refuses this mapping (INVALID_REQUEST).'],
      ['mappings[0].upsertKey[4]', 'upsertKey names "id", but no fieldMapping entry writes it, so it is blank on every row and the import '
        + 'endpoint refuses this mapping (INVALID_REQUEST).'],
    ]);
    for (const f of findings) {
      expect(f).toMatchObject({
        severity: 'error', rule: MAPPING_UPSERT_KEY_UNMATCHABLE, where: 'mapping "contact_import" · object "crm_contact"',
      });
      expect(f.message.length).toBeLessThanOrEqual(200);
    }
  });

  it('judges what a mapping writes for an object of another package too, and only that', () => {
    expect(judge(['emial'], {}, { objects: [] }).map((f) => f.message)).toEqual([expect.stringContaining('no fieldMapping entry writes it')]);
    expect(judge(['topics'], {}, { objects: [] })).toEqual([]);
  });

  it('leaves an insert mapping, a pull and an unreadable body alone', () => {
    expect(judge(['emial'], { mode: 'insert' })).toEqual([]);
    expect(judge(['emial'], { mode: undefined })).toEqual([]);
    expect(judge(['emial'], { connectorSource: { connector: 'erp' } })).toEqual([]);
    expect(judge(['emial'], { datasourceSource: { object: 'erp_contact' } })).toEqual([]);
    expect(judge('email')).toEqual([]);
    expect(judge(['emial'], { fieldMapping: undefined })).toEqual([]);
    expect(validateMappingUpsertKeys({})).toEqual([]);
  });

  it('`os explain` says why', () => {
    const text = explainRule(MAPPING_UPSERT_KEY_UNMATCHABLE)!.paragraphs.join('\n');
    for (const fact of ['before any row, on the dry run and the commit alike', 'no `fieldMapping` entry writes', '`matchFields`']) {
      expect(text).toContain(fact);
    }
  });
});
