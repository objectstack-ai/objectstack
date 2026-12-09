// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35897 · #35899] The one reading of a `relatedLists` entry's name and the
 * built-in tab vocabulary every reader shares.
 */
import { describe, expect, it } from 'vitest';
import {
  RECORD_PAGE_BUILTIN_TABS,
  RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX,
  RECORD_PAGE_LONG_TEXT_FIELD_TYPES,
  RELATED_LIST_BUILTIN_PART_OF,
  isRecordPageBuiltinTab,
  isRecordPageLongTextFieldType,
  recordPageFieldTabEntry,
  recordPageFieldTabEntryField,
  relatedListEntryName,
  relatedListFieldTabRefusals,
} from './related-list-entry';
import { ObjectSchema } from './object.zod';

describe('relatedListEntryName', () => {
  it('reads a bare name and the object form alike', () => {
    expect(relatedListEntryName('task')).toBe('task');
    expect(relatedListEntryName('event.related_to')).toBe('event.related_to');
    expect(relatedListEntryName({ list: 'quote_line', columns: ['product'] })).toBe('quote_line');
  });

  it('names nothing for any other value', () => {
    for (const value of [undefined, null, 1, ['task'], {}, { list: 1 }]) {
      expect(relatedListEntryName(value)).toBeUndefined();
    }
  });
});

describe('the built-in tab vocabulary', () => {
  it('is the three platform objects the record page draws as its own tabs, in their default order', () => {
    expect(RECORD_PAGE_BUILTIN_TABS).toEqual(['sys_attachment', 'sys_approval_request', 'sys_activity']);
    for (const name of RECORD_PAGE_BUILTIN_TABS) expect(isRecordPageBuiltinTab(name)).toBe(true);
    expect(isRecordPageBuiltinTab('sys_comment')).toBe(false);
    expect(isRecordPageBuiltinTab({ list: 'sys_attachment' })).toBe(false);
  });

  it('maps the parts of the activity stream to the stream tab, and names no tab as a part', () => {
    expect(RELATED_LIST_BUILTIN_PART_OF).toEqual({ sys_comment: 'sys_activity', sys_audit_log: 'sys_activity' });
    for (const tab of Object.values(RELATED_LIST_BUILTIN_PART_OF)) expect(isRecordPageBuiltinTab(tab)).toBe(true);
    for (const part of Object.keys(RELATED_LIST_BUILTIN_PART_OF)) expect(isRecordPageBuiltinTab(part)).toBe(false);
  });
});

/**
 * [#40473] A long-text field's tab: `field:FIELD`, the entry (and tab address)
 * of the tab the default record page draws for a `markdown` / `richtext` /
 * `html` field. The parse judges it against the object's own fields.
 */
describe('the long-text field tab entry', () => {
  it('names the long-text field types, and not textarea', () => {
    expect(RECORD_PAGE_LONG_TEXT_FIELD_TYPES).toEqual(['markdown', 'richtext', 'html']);
    for (const type of RECORD_PAGE_LONG_TEXT_FIELD_TYPES) expect(isRecordPageLongTextFieldType(type)).toBe(true);
    for (const type of ['textarea', 'text', undefined, 1]) expect(isRecordPageLongTextFieldType(type)).toBe(false);
  });

  it('reads field:FIELD as the field, and nothing else as one', () => {
    expect(RECORD_PAGE_FIELD_TAB_ENTRY_PREFIX).toBe('field:');
    expect(recordPageFieldTabEntry('body')).toBe('field:body');
    expect(recordPageFieldTabEntryField('field:body')).toBe('body');
    for (const value of ['field:', 'fields:body', 'task', 'sys_activity', { list: 'field:body' }, undefined]) {
      expect(recordPageFieldTabEntryField(value)).toBeUndefined();
    }
  });

  it('judges only field: entries, naming a missing field and a field of another type', () => {
    const fields = { body: { type: 'markdown' }, summary: { type: 'textarea' } };
    expect(relatedListFieldTabRefusals(['field:body', 'task', 'sys_activity'], fields)).toEqual([]);
    const refusals = relatedListFieldTabRefusals(['task', 'field:nope', 'field:summary'], fields);
    expect(refusals.map((r) => r.index)).toEqual([1, 2]);
    expect(refusals[0].message).toContain("'field:nope' names no field of this object");
    expect(refusals[1].message).toContain("names the field 'summary' of type 'textarea'");
  });
});

describe('ObjectSchema.relatedLists — a field:FIELD entry', () => {
  const article = (relatedLists: unknown[]) => ({
    name: 'kb_article',
    label: 'Article',
    fields: {
      title: { type: 'text', label: 'Title' },
      body: { type: 'markdown', label: 'Body' },
      summary: { type: 'textarea', label: 'Summary' },
    },
    relatedLists,
  });

  it('accepts an entry naming one of its long-text fields, beside a child and a built-in (control)', () => {
    const parsed = ObjectSchema.safeParse(article(['field:body', 'task', 'sys_activity']));
    expect(parsed.success).toBe(true);
  });

  it.each([
    ['names no field of the object', 'field:nope', 'names no field of this object'],
    ['names a textarea field', 'field:summary', "of type 'textarea'"],
  ])('refuses an entry that %s, at the entry', (_label, entry, phrase) => {
    const parsed = ObjectSchema.safeParse(article(['task', entry]));
    expect(parsed.success).toBe(false);
    const issues = parsed.error!.issues.filter((i) => i.path.join('.') === 'relatedLists.1');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain(phrase);
  });

  it('refuses the object form naming a field tab: it is written only bare', () => {
    expect(ObjectSchema.safeParse(article([{ list: 'field:body', label: 'Body' }])).success).toBe(false);
  });
});
