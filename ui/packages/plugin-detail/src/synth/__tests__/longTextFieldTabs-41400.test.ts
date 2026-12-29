/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41400 — a long-text field (`markdown`, `richtext`, `html`) gets
 * a tab of its own on the synthesized record page only where the object
 * declares one: a `fieldTabs` entry naming the field's own group. Its type
 * alone makes no tab (this reverses objectstack#40473).
 *
 * Pure and read off `buildDefaultPageSchema`'s real output, each fact beside
 * its control:
 *
 *  - with no `fieldTabs`, the field draws in its group like any other field:
 *    no extra tab, nothing hidden from the overview;
 *  - the same object with the field's group in `fieldTabs` draws it as the
 *    field tab `fields:KEY`, right after the overview, and the overview no
 *    longer draws that group;
 *  - the partition, the pin decision and the tab a cited field opens follow
 *    the declaration, never the field's type.
 */

import { describe, it, expect } from 'vitest';
import { PageSchema } from '@objectstack/spec/ui';
import { buildDefaultPageSchema, type ObjectDefLike } from '../buildDefaultPageSchema';
import { buildDefaultPageColumns, fieldTabIdOfField, recordPageColumnOfTab, recordPagePinsDetails } from '../recordPageColumns';

/** An article whose body (markdown) shares the `basic` group with its other fields. */
const article: ObjectDefLike = {
  name: 'article',
  label: 'Article',
  fieldGroups: [{ key: 'basic', label: 'Basic' }],
  fields: {
    title: { name: 'title', label: 'Title', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body', type: 'markdown', group: 'basic' },
    status: { name: 'status', label: 'Status', type: 'text', group: 'basic' },
    summary: { name: 'summary', label: 'Summary', type: 'textarea' },
  },
} as ObjectDefLike;

/** The same article, its body given a group of its own (no tab declared yet). */
const articleBodyGroup: ObjectDefLike = {
  ...article,
  fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'content', label: 'Content' }],
  fields: { ...article.fields, body: { ...article.fields!.body, group: 'content' } },
} as ObjectDefLike;

/** The author's declaration: the body's group drawn as a tab. */
const articleBodyTab: ObjectDefLike = {
  ...articleBodyGroup,
  fieldTabs: [{ key: 'content', groups: ['content'] }],
} as ObjectDefLike;

const related = [{ objectName: 'task', relationshipField: 'article_id', title: 'Tasks' }];

const itemsOf = (page: any): any[] => page.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items;
const values = (page: any): string[] => itemsOf(page).map((item: any) => item.value);
const detailsNodes = (item: any): any[] => item.children.filter((n: any) => n.type === 'record:details');
const groupsOf = (item: any): unknown[] =>
  detailsNodes(item).flatMap((n: any) => (n.properties?.sections ?? []).map((s: any) => s.group ?? s.fields));
const hideFieldsOf = (item: any): unknown[] => detailsNodes(item).map((n: any) => n.properties?.hideFields);

describe('a long-text field with no fieldTabs draws in its group (objectstack#41400)', () => {
  it('a markdown field makes no tab: the strip is the overview, then the related and built-in tabs', () => {
    const page = buildDefaultPageSchema({ ...article, enable: { files: true } }, { related });
    expect(values(page)).toEqual(['details', 'related:task.article_id', 'attachments', 'timeline']);
    expect(values(page).some((value) => value.startsWith('field:'))).toBe(false);
  });

  it('the overview draws its group whole and hides nothing', () => {
    const page = buildDefaultPageSchema(article, { related, hideDiscussion: true });
    const overview = itemsOf(page)[0];
    expect(groupsOf(overview)).toEqual(['basic', ['summary']]);
    expect(hideFieldsOf(overview)).toEqual([undefined]);
  });

  it('richtext and html fields, and one in a group of its own, make no tab either', () => {
    const def = {
      ...articleBodyGroup,
      fields: {
        notes: { name: 'notes', label: 'Notes', type: 'richtext' },
        ...articleBodyGroup.fields,
        raw: { name: 'raw', label: 'Raw', type: 'html', group: 'basic' },
      },
    } as ObjectDefLike;
    const page = buildDefaultPageSchema(def, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'related:task.article_id']);
    expect(groupsOf(itemsOf(page)[0])).toEqual(['basic', 'content', ['notes', 'summary']]);
    expect(hideFieldsOf(itemsOf(page)[0])).toEqual([undefined]);
  });

  it('the partition has no tab beside the details, so a page of only details does not pin', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(article, { hideDiscussion: true }))!;
    expect(columns).not.toBeNull();
    expect(columns.fieldTabs).toEqual([]);
    expect(Object.keys(columns)).not.toContain('longTextTabs');
    expect(recordPagePinsDetails(1200, columns, true)).toBe(false);
  });

  it('a cited long-text field answers no tab: the overview draws it', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(article, { related, hideDiscussion: true }));
    expect(fieldTabIdOfField(columns, article, 'body')).toBeNull();
  });

  it('`field:FIELD` is no tab value the synthesizer emits: a page carrying one is drawn as written', () => {
    expect(recordPageColumnOfTab('field:body')).toBeNull();
    // CONTROL: a declared field tab's value lays out as a column of its own.
    expect(recordPageColumnOfTab('fields:content')).toBe('fields');
  });
});

describe('the same field drawn as a tab where fieldTabs names its group (objectstack#41400)', () => {
  it('the declared tab sits right after the overview, and the overview no longer draws the group', () => {
    const page = buildDefaultPageSchema({ ...articleBodyTab, enable: { files: true } }, { related });
    expect(values(page)).toEqual(['details', 'fields:content', 'related:task.article_id', 'attachments', 'timeline']);
    expect(groupsOf(itemsOf(page)[0])).toEqual(['basic', ['summary']]);
    const tab = itemsOf(page)[1];
    expect(tab.label).toBe('Content');
    expect(groupsOf(tab)).toEqual(['content']);
    expect(hideFieldsOf(tab)).toEqual([undefined]);
    // CONTROL: the same object with the group but no declaration keeps it in the overview.
    const control = buildDefaultPageSchema({ ...articleBodyGroup, enable: { files: true } }, { related });
    expect(values(control)).toEqual(['details', 'related:task.article_id', 'attachments', 'timeline']);
    expect(groupsOf(itemsOf(control)[0])).toEqual(['basic', 'content', ['summary']]);
  });

  it('a declared relatedLists does not move it: it stays right after the overview', () => {
    const page = buildDefaultPageSchema({ ...articleBodyTab, relatedLists: ['sys_activity', 'task'] } as ObjectDefLike, { related });
    expect(values(page)).toEqual(['details', 'fields:content', 'timeline', 'related:task.article_id']);
  });

  it('the partition lays the tab out as a field tab, a tab to pin the details beside', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(articleBodyTab, { hideDiscussion: true }))!;
    expect(columns.fieldTabs?.map((tab) => [tab.id, tab.groups])).toEqual([['fields:content', ['content']]]);
    expect(recordPagePinsDetails(1200, columns, true)).toBe(true);
  });

  it('a cited long-text field answers the declared tab; CONTROL: a field of the overview answers none', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(articleBodyTab, { related, hideDiscussion: true }));
    expect(fieldTabIdOfField(columns, articleBodyTab, 'body')).toBe('fields:content');
    expect(fieldTabIdOfField(columns, articleBodyTab, 'title')).toBeNull();
  });

  it('the seed Studio writes from the page still parses', () => {
    const synth = buildDefaultPageSchema(articleBodyTab, { related });
    const body = { name: 'article_record', label: 'Article Record', type: 'record', object: 'article', regions: synth.regions };
    const parsed = PageSchema.safeParse(body);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual([]);
  });
});
