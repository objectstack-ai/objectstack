// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41411] The bare `relatedLists` entry `'*'` ("the remaining lists here, in
 * default order"). Accepted once, bare, in an object's own `relatedLists`;
 * refused everywhere one list is named, each refusal naming its location.
 * Every refusal row differs from an accepted control by one value alone.
 */
import { describe, it, expect } from 'vitest';
import { ObjectExtensionSchema, ObjectSchema, RelatedListEntrySchema } from './object.zod';
import {
  RELATED_LISTS_REMAINDER,
  isRelatedListsRemainder,
  relatedListEntryName,
  relatedListsRemainderIndex,
} from './related-list-entry';

const object = (extra: Record<string, unknown>) => ({
  name: 'lead',
  label: 'Lead',
  fields: { name: { type: 'text', label: 'Name' } },
  ...extra,
});

interface Found { path: string; message: string }
const issues = (schema: { safeParse: (v: unknown) => any }, input: unknown): Found[] => {
  const parsed = schema.safeParse(input);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue: { path: PropertyKey[]; message: string }) => ({ path: issue.path.join('.'), message: issue.message }));
};

describe("the remainder entry '*'", () => {
  it('is the bare string *, and names no list', () => {
    expect(RELATED_LISTS_REMAINDER).toBe('*');
    expect(isRelatedListsRemainder('*')).toBe(true);
    expect(isRelatedListsRemainder({ list: '*' })).toBe(false);
    expect(relatedListEntryName('*')).toBeUndefined();
    expect(relatedListEntryName({ list: '*' })).toBeUndefined();
    expect(relatedListEntryName('task')).toBe('task');
    expect(relatedListsRemainderIndex(['task', '*'])).toBe(1);
    expect(relatedListsRemainderIndex(['task'])).toBe(-1);
    expect(relatedListsRemainderIndex(undefined)).toBe(-1);
  });

  it.each([
    [['*']],
    [[{ list: 'task', label: 'To do' }, '*']],
    [['task', '*', 'sys_activity']],
    [['*', 'sys_attachment']],
  ])('an object accepts %j', (relatedLists) => {
    expect(issues(ObjectSchema, object({ relatedLists }))).toEqual([]);
    expect(RelatedListEntrySchema.safeParse('*').success).toBe(true);
  });

  it('a second * is refused at its own index, naming the first', () => {
    const found = issues(ObjectSchema, object({ relatedLists: ['*', 'task', '*'] }));
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe('relatedLists.2');
    expect(found[0].message).toContain("already at relatedLists[0]");
    // Control: one '*'.
    expect(issues(ObjectSchema, object({ relatedLists: ['*', 'task'] }))).toEqual([]);
  });

  it('{ list: "*" } is refused, at its list', () => {
    const found = issues(ObjectSchema, object({ relatedLists: [{ list: '*', label: 'Rest' }] }));
    expect(found.some((i) => i.path === 'relatedLists.0.list' || i.path === 'relatedLists.0')).toBe(true);
    expect(found.map((i) => i.message).join('\n')).toContain("is written only as a bare entry of an object's own relatedLists");
    expect(issues(ObjectSchema, object({ relatedLists: [{ list: 'task', label: 'Rest' }] }))).toEqual([]);
  });

  it("a field group's relatedList refuses *", () => {
    const found = issues(ObjectSchema, object({ fieldGroups: [{ key: 'rest', label: 'Rest', relatedList: '*' }] }));
    expect(found.map((i) => i.path)).toContain('fieldGroups.0.relatedList');
    expect(found.map((i) => i.message).join('\n')).toContain('is written only as a bare entry');
  });

  it("an extension's place anchor and its relatedLists refuse *", () => {
    const extension = (extra: Record<string, unknown>) => ({
      extend: 'crm_lead',
      fields: { region__c: { type: 'text', label: 'Region' } },
      ...extra,
    });
    const anchor = issues(ObjectExtensionSchema, extension({ place: [{ list: 'contract', after: '*' }] }));
    expect(anchor.map((i) => i.path)).toContain('place.0.after');
    expect(anchor.map((i) => i.message).join('\n')).toContain('is written only as a bare entry');
    expect(issues(ObjectExtensionSchema, extension({ place: [{ list: 'contract', after: 'task' }] }))).toEqual([]);
    const tabs = issues(ObjectExtensionSchema, extension({ relatedLists: ['task', '*'] }));
    expect(tabs.some((i) => i.path.startsWith('relatedLists.1'))).toBe(true);
    expect(issues(ObjectExtensionSchema, extension({ relatedLists: ['task'] }))).toEqual([]);
  });
});
