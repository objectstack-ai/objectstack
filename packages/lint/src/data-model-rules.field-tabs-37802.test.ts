// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37802 — `object/field-tabs-empty-overview`: an object whose
 * `fieldTabs` move every field out of the record page's overview is warned
 * (the overview stays its first tab, with no field). CONTROL: the same object
 * with one group, or one ungrouped field, left in the overview is silent, and
 * so is an object without `fieldTabs`. Membership is the page's: a group's own
 * `fields` list first, then a field's `group`; hidden fields and ungrouped
 * system fields are not drawn, so they do not count.
 */

import { describe, expect, it } from 'vitest';
import { lintDataModel } from './data-model-rules.js';

const RULE = 'object/field-tabs-empty-overview';

const policy = (fieldTabs: unknown, extraFields: Record<string, unknown> = {}) => ({
  name: 'policy',
  nameField: 'title',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'content', label: 'Content' },
  ],
  fields: {
    title: { type: 'text', group: 'basic' },
    body: { type: 'textarea', group: 'content' },
    ...extraFields,
  },
  ...(fieldTabs === undefined ? {} : { fieldTabs }),
});

const findings = (obj: unknown) => lintDataModel([obj]).filter((i) => i.rule === RULE);

describe(`${RULE} (objectstack#37802)`, () => {
  it('warns when every field is moved into a field tab, at the object\'s fieldTabs', () => {
    const [finding, ...rest] = findings(policy([{ key: 'all', groups: ['basic', 'content'] }]));
    expect(rest).toEqual([]);
    expect(finding.severity).toBe('warning');
    expect(finding.path).toBe('objects[0].fieldTabs');
    expect(finding.message).toContain('"policy"');
  });

  it('two tabs that together take every group warn too', () => {
    expect(findings(policy([{ key: 'a', groups: ['basic'] }, { key: 'b', groups: ['content'] }]))).toHaveLength(1);
  });

  it('membership spelled by the groups\' own `fields` lists is read as the page reads it', () => {
    const listed = {
      name: 'policy',
      nameField: 'title',
      fieldGroups: [
        { key: 'basic', label: 'Basic', fields: ['title'] },
        { key: 'content', label: 'Content', fields: ['body'] },
      ],
      fields: { title: { type: 'text' }, body: { type: 'textarea' } },
    };
    expect(findings({ ...listed, fieldTabs: [{ key: 'all', groups: ['basic', 'content'] }] })).toHaveLength(1);
    // CONTROL: the same lists with one group left in the overview.
    expect(findings({ ...listed, fieldTabs: [{ key: 'content', groups: ['content'] }] })).toEqual([]);
  });

  it('a field the overview would not draw does not keep it from being empty: hidden, or an ungrouped system field', () => {
    const all = [{ key: 'all', groups: ['basic', 'content'] }];
    expect(findings(policy(all, { secret: { type: 'text', hidden: true } }))).toHaveLength(1);
    expect(findings(policy(all, { created_at: { type: 'datetime' } }))).toHaveLength(1);
  });

  it('CONTROL: a group left in the overview, an ungrouped field, or no fieldTabs is silent', () => {
    expect(findings(policy([{ key: 'content', groups: ['content'] }]))).toEqual([]);
    expect(findings(policy([{ key: 'all', groups: ['basic', 'content'] }], { status: { type: 'text' } }))).toEqual([]);
    expect(findings(policy(undefined))).toEqual([]);
  });
});
