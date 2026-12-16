// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41411] The bare `relatedLists` entry `'*'` (the remaining lists, in
 * default order) names no list: `validateRelatedListRefs` judges no name for
 * it, `defineStack` agrees, and the i18n walk asks no `_relatedLists` key for
 * it. Each case's control is a name that does name a list.
 */
import { describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';

import { RELATED_LIST_REF_UNKNOWN, validateRelatedListRefs } from './validate-related-list-refs.js';
import { collectExpectedEntries } from './i18n-walk.js';
import { EXTENSION_PLACEMENT_ANCHOR_MISSING, validateExtensionPlacement } from './validate-extension-placement.js';

const lead = (extra: Record<string, unknown> = {}) => ({
  name: 'rlr_lead',
  label: 'Lead',
  fields: { name: { type: 'text', label: 'Name' } },
  ...extra,
});
const task = { name: 'rlr_task', label: 'Task', fields: { lead_id: { type: 'lookup', label: 'Lead', reference: 'rlr_lead' } } };
const note = { name: 'rlr_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } };
const stackOf = (parent: Record<string, unknown>) => ({ objects: [parent, task, note] });
const rules = (stack: Record<string, unknown>) =>
  validateRelatedListRefs(stack).map((f) => [f.rule, f.path]);

describe("relatedLists '*' in lint (#41411)", () => {
  it('validateRelatedListRefs reports nothing for *, and still judges the names beside it', () => {
    expect(rules(stackOf(lead({ relatedLists: [{ list: 'rlr_task', label: 'To do' }, '*'] })))).toEqual([]);
    expect(rules(stackOf(lead({ relatedLists: ['*', 'rlr_note'] })))).toEqual([
      [RELATED_LIST_REF_UNKNOWN, 'objects[0].relatedLists[1]'],
    ]);
  });

  it('defineStack accepts *, as the rule does', () => {
    expect(() => defineStack({ manifest: { id: 'com.test.rlr', version: '1.0.0', type: 'app', name: 'RLR' }, ...stackOf(lead({ relatedLists: ['rlr_task', '*'] })) } as never)).not.toThrow();
  });

  it('the i18n walk asks a key for a labelled entry, none for *', () => {
    const keys = collectExpectedEntries(stackOf(lead({ relatedLists: [{ list: 'rlr_task', label: 'To do' }, '*'] })), { warnedGroups: new Set() })
      .map((e) => e.path.join('.'))
      .filter((path) => path.includes('_relatedLists'));
    expect(keys).toEqual(['objects.rlr_lead._relatedLists.rlr_task.label']);
  });

  it('an extension list at a missing anchor is told it lands right before *, else at the end of the tabs', () => {
    const placed = (relatedLists: unknown[]) =>
      validateExtensionPlacement({
        objects: [lead({ relatedLists })],
        objectExtensions: [{ extend: 'rlr_lead', place: [{ list: 'rlr_task', after: 'rlr_nope' }] }],
      });
    const [star] = placed(['*']);
    expect(star.rule).toBe(EXTENSION_PLACEMENT_ANCHOR_MISSING);
    expect(star.message).toContain("so the item goes right before '*'.");
    expect(star.hint).toContain("drop the anchor to place the list right before '*', first among the remaining lists.");
    // control: the same placement on a list with no '*'
    const [plain] = placed(['rlr_note']);
    expect(plain.message).toContain('so the item goes to the end.');
    expect(plain.hint).toContain('drop the anchor to place the list at the end of the tabs.');
  });
});
