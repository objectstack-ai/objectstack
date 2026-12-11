/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40473 — each long-text field (`markdown`, `richtext`, `html`)
 * gets a tab of its own on the synthesized record page.
 *
 * Pure and read off `buildDefaultPageSchema`'s real output: the tabs lead the
 * strip in field-definition order, labelled with the field's label; no field
 * body draws the field (the overview and a field tab hide it, even where a
 * group names it, and the group keeps its other fields); a declared
 * `relatedLists` never moves them (ruling 7535965032: fixed at the front, as
 * field tabs are); the partition lays each out as a column of its own and a
 * long-text tab is a tab to pin the details beside. Each fact sits beside its
 * control.
 */

import { describe, it, expect } from 'vitest';
import { PageSchema } from '@objectstack/spec/ui';
import { buildDefaultPageSchema, type ObjectDefLike } from '../buildDefaultPageSchema';
import { buildDefaultPageColumns, fieldTabIdOfField, recordPageColumnOfTab, recordPagePinsDetails } from '../recordPageColumns';
import { buildLongTextTabItems, longTextTabFieldOf, longTextTabFields } from '../longTextFieldTabs';

const article: ObjectDefLike = {
  name: 'article',
  label: 'Article',
  fieldGroups: [{ key: 'basic', label: 'Basic' }],
  fields: {
    title: { name: 'title', label: 'Title', type: 'text', group: 'basic' },
    category: { name: 'category', label: 'Category', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body', type: 'markdown', group: 'basic' },
    status: { name: 'status', label: 'Status', type: 'text', group: 'basic' },
    summary: { name: 'summary', label: 'Summary', type: 'textarea' },
  },
} as ObjectDefLike;

const related = [{ objectName: 'task', relationshipField: 'article_id', title: 'Tasks' }];

const itemsOf = (page: any): any[] => page.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items;
const values = (page: any): string[] => itemsOf(page).map((item: any) => item.value);
const detailsNodes = (item: any): any[] => item.children.filter((n: any) => n.type === 'record:details');
const hideFieldsOf = (item: any): unknown[] => detailsNodes(item).map((n: any) => n.properties?.hideFields);

describe('long-text field tabs — the synthesized page (objectstack#40473)', () => {
  it('CONTROL: a textarea is no long-text field; no tab, and the overview hides nothing', () => {
    const def = { ...article, fields: { ...article.fields, body: { ...article.fields!.body, type: 'textarea' } } };
    const page = buildDefaultPageSchema(def as ObjectDefLike, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'related:task.article_id']);
    expect(hideFieldsOf(itemsOf(page)[0])).toEqual([undefined]);
  });

  it('a markdown field leads the tabs, labelled with its label, drawn alone in one record:details', () => {
    const page = buildDefaultPageSchema({ ...article, enable: { files: true } }, { related });
    expect(values(page)).toEqual(['details', 'field:body', 'related:task.article_id', 'attachments', 'timeline']);
    const tab = itemsOf(page)[1];
    expect(tab.label).toBe('Body');
    expect(tab.children).toEqual([
      { type: 'record:details', properties: { sections: [{ columns: 1, fields: ['body'] }] } },
    ]);
  });

  it('the overview hides the field, and its group keeps the other fields', () => {
    const page = buildDefaultPageSchema(article, { related, hideDiscussion: true });
    const overview = itemsOf(page)[0];
    expect(hideFieldsOf(overview)).toEqual([['body']]);
    // The group is still referenced whole: `record:details` drops only the hidden field.
    expect(detailsNodes(overview)[0].properties.sections.map((s: any) => s.group ?? s.fields)).toEqual(['basic', ['summary']]);
  });

  it('several long-text fields keep field-definition order, html and richtext included; a hidden one is skipped', () => {
    const def = {
      ...article,
      fields: {
        notes: { name: 'notes', label: 'Notes', type: 'richtext' },
        ...article.fields,
        raw: { name: 'raw', label: 'Raw', type: 'html' },
        internal: { name: 'internal', label: 'Internal', type: 'markdown', hidden: true },
      },
    } as ObjectDefLike;
    expect(longTextTabFields(def)).toEqual(['notes', 'body', 'raw']);
    const page = buildDefaultPageSchema(def, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'field:notes', 'field:body', 'field:raw', 'related:task.article_id']);
    expect(hideFieldsOf(itemsOf(page)[0])).toEqual([['notes', 'body', 'raw']]);
  });

  it('leads the object\'s field tabs too, and a field tab drawing the field hides it', () => {
    const def = {
      ...article,
      fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'content', label: 'Content' }],
      fields: { ...article.fields, body: { ...article.fields!.body, group: 'content' }, lede: { name: 'lede', label: 'Lede', type: 'text', group: 'content' } },
      fieldTabs: [{ key: 'content', groups: ['content'] }],
    } as ObjectDefLike;
    const page = buildDefaultPageSchema(def, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'field:body', 'fields:content', 'related:task.article_id']);
    expect(hideFieldsOf(itemsOf(page)[2])).toEqual([['body']]);
  });

  it('a declared relatedLists does not move them: they stay first, in field-definition order, ahead of the field tabs', () => {
    const def = {
      ...article,
      fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'more', label: 'More' }],
      fields: {
        ...article.fields,
        notes: { name: 'notes', label: 'Notes', type: 'richtext' },
        lede: { name: 'lede', label: 'Lede', type: 'text', group: 'more' },
      },
      fieldTabs: [{ key: 'more', groups: ['more'] }],
      relatedLists: ['sys_activity', 'task'],
    } as ObjectDefLike;
    const page = buildDefaultPageSchema(def, { related });
    expect(values(page)).toEqual(['details', 'field:body', 'field:notes', 'fields:more', 'timeline', 'related:task.article_id']);
    // CONTROL: the declared list does arrange the tabs it names.
    const control = buildDefaultPageSchema({ ...def, relatedLists: ['task', 'sys_activity'] }, { related });
    expect(values(control)).toEqual(['details', 'field:body', 'field:notes', 'fields:more', 'related:task.article_id', 'timeline']);
  });

  it('reads the field off a long-text tab value, and nothing off any other tab', () => {
    expect(longTextTabFieldOf('field:body')).toBe('body');
    expect(longTextTabFieldOf('field:')).toBeUndefined();
    expect(longTextTabFieldOf('fields:basic')).toBeUndefined();
    expect(longTextTabFieldOf('related:task.article_id')).toBeUndefined();
    expect(buildLongTextTabItems(undefined)).toEqual([]);
  });

  it('the seed Studio writes from the page still parses with a long-text tab', () => {
    const synth = buildDefaultPageSchema(article, { related });
    const body = { name: 'article_record', label: 'Article Record', type: 'record', object: 'article', regions: synth.regions };
    const parsed = PageSchema.safeParse(body);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual([]);
  });
});

describe('long-text field tabs — the partition (objectstack#40473)', () => {
  it('lays a field:FIELD tab out as a column of its own', () => {
    expect(recordPageColumnOfTab('field:body')).toBe('longText');
    expect(recordPageColumnOfTab('field:')).toBeNull();
    const columns = buildDefaultPageColumns(buildDefaultPageSchema({ ...article, enable: { files: true } }, { related }))!;
    expect(columns).not.toBeNull();
    expect(columns.longTextTabs?.map((t) => [t.id, t.field, t.label])).toEqual([['field:body', 'body', 'Body']]);
    expect(columns.related.map((n: any) => n.type)).toEqual(['record:related_list', 'record:attachments']);
  });

  it('a long-text tab is a tab to pin the details beside; without one, a page of only details does not pin', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(article, { hideDiscussion: true }))!;
    expect(columns.timeline).toEqual([]);
    expect(columns.related).toEqual([]);
    expect(recordPagePinsDetails(1200, columns, true)).toBe(true);
    expect(recordPagePinsDetails(1200, { ...columns, longTextTabs: [] }, true)).toBe(false);
  });
});

describe('long-text field tabs — the tab a cited section opens (objectstack#40473)', () => {
  it("a long-text field answers its own tab, even where a field tab draws the field's group; CONTROL: its sibling answers the field tab", () => {
    const def = { ...article, fieldTabs: [{ key: 'basic', groups: ['basic'] }] } as ObjectDefLike;
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { related, hideDiscussion: true }));
    expect(fieldTabIdOfField(columns, def, 'body')).toBe('field:body');
    expect(fieldTabIdOfField(columns, def, 'category')).toBe('fields:basic');
  });

  it('CONTROL: without fieldTabs a field the overview draws answers no tab', () => {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(article, { related, hideDiscussion: true }));
    expect(fieldTabIdOfField(columns, article, 'body')).toBe('field:body');
    expect(fieldTabIdOfField(columns, article, 'summary')).toBeNull();
  });
});
