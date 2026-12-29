/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37802 — the object's `fieldTabs` (`ObjectSchema.fieldTabs`,
 * ADR-0085's Note of 2026-11-27), as the synthesized record page places them.
 *
 * Pure and read off `buildDefaultPageSchema`'s real output: a field tab takes
 * its groups' sections out of the overview and sits right after it, in
 * declared order, before every related and built-in tab; its `fields:<key>`
 * id lays out as a column of its own; a group the object does not declare is
 * skipped, and a tab left with none is not placed. Each fact sits beside its
 * control: the same object without `fieldTabs`.
 */

import { describe, it, expect } from 'vitest';
import { buildDefaultPageSchema, fieldTabPlacement, type ObjectDefLike } from '../buildDefaultPageSchema';
import {
  buildDefaultPageColumns,
  fieldTabIdOfField,
  recordPageColumnOfTab,
  recordPagePinsDetails,
} from '../recordPageColumns';

const policy: ObjectDefLike = {
  name: 'policy',
  label: 'Policy',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'content', label: 'Content', icon: 'file-text' },
    { key: 'import', label: 'Original' },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' },
    owner: { name: 'owner', label: 'Owner', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body', type: 'textarea', group: 'content' },
    source_file: { name: 'source_file', label: 'Source file', type: 'text', group: 'import' },
  },
} as ObjectDefLike;

const related = [{ objectName: 'task', relationshipField: 'policy_id', title: 'Tasks' }];

const itemsOf = (page: any): any[] => page.regions[0].components.find((n: any) => n.type === 'page:tabs').properties.items;
const values = (page: any): string[] => itemsOf(page).map((item: any) => item.value);
const groupsOf = (node: any): string[] =>
  (node?.properties?.sections ?? []).map((s: any) => s.group ?? (s.fields ? `[${s.fields.join(',')}]` : s.name));
const overviewGroups = (page: any): string[] =>
  itemsOf(page)[0].children.filter((n: any) => n.type === 'record:details').flatMap(groupsOf);

describe('fieldTabs — the synthesized page places the field tabs (objectstack#37802)', () => {
  it('CONTROL: without fieldTabs the overview holds every group and the tabs are the related ones', () => {
    const page = buildDefaultPageSchema(policy, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'related:task.policy_id']);
    expect(overviewGroups(page)).toEqual(['basic', 'content', 'import', '[name]']);
  });

  it('a two-group tab takes both groups, in its order, out of the overview, right after it', () => {
    const def = { ...policy, fieldTabs: [{ key: 'content', groups: ['import', 'content'] }] };
    const page = buildDefaultPageSchema(def, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'fields:content', 'related:task.policy_id']);
    // The overview keeps the groups no tab names and the ungrouped fields.
    expect(overviewGroups(page)).toEqual(['basic', '[name]']);
    const tab = itemsOf(page)[1];
    expect(tab.children.map((n: any) => n.type)).toEqual(['record:details']);
    expect(groupsOf(tab.children[0])).toEqual(['import', 'content']);
    // Its title and icon are its first group's (no label/icon of its own in v1).
    expect(tab.label).toBe('Original');
    expect(tab.icon).toBeUndefined();
  });

  it('two tabs keep their declared order, before the related lists, attachments and the stream', () => {
    const def = {
      ...policy,
      enable: { files: true },
      fieldTabs: [
        { key: 'original', groups: ['import'] },
        { key: 'content', groups: ['content'] },
      ],
    };
    const page = buildDefaultPageSchema(def, { related });
    expect(values(page)).toEqual(['details', 'fields:original', 'fields:content', 'related:task.policy_id', 'attachments', 'timeline']);
    expect(itemsOf(page)[2].icon).toBe('file-text');
    // A declared `relatedLists` places the related tabs only: no entry moves a field tab.
    const declared = buildDefaultPageSchema({ ...def, relatedLists: [{ list: 'task' }] } as ObjectDefLike, { related });
    expect(values(declared).slice(0, 4)).toEqual(['details', 'fields:original', 'fields:content', 'related:task.policy_id']);
  });

  it('a group the object does not declare is skipped; a tab left with none is not placed', () => {
    const def = {
      ...policy,
      fieldTabs: [
        { key: 'gone', groups: ['no_such_group'] },
        { key: 'content', groups: ['no_such_group', 'content'] },
      ],
    };
    const page = buildDefaultPageSchema(def, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'fields:content', 'related:task.policy_id']);
    expect(groupsOf(itemsOf(page)[1].children[0])).toEqual(['content']);
    expect(overviewGroups(page)).toEqual(['basic', 'import', '[name]']);
  });

  it('a group named by two tabs is drawn once, in the first', () => {
    const placed = fieldTabPlacement(
      { ...policy, fieldTabs: [{ key: 'a', groups: ['content'] }, { key: 'b', groups: ['content', 'import'] }] },
      // The `{ group }` reference form `resolveDetailSections` hands it.
      [{ group: 'basic' }, { group: 'content' }, { group: 'import' }],
    )!;
    expect(placed.tabs.map((t) => [t.key, t.sections.map((s) => s.group)])).toEqual([
      ['a', ['content']],
      ['b', ['import']],
    ]);
    expect(placed.overview).toEqual([{ group: 'basic' }]);
  });

  it('every group moved out leaves the overview an empty field body, still the first tab', () => {
    const def = { ...policy, fields: { ...policy.fields, name: { ...policy.fields!.name, group: 'basic' } }, fieldTabs: [{ key: 'all', groups: ['basic', 'content', 'import'] }] };
    const page = buildDefaultPageSchema(def as ObjectDefLike, { related, hideDiscussion: true });
    expect(values(page)).toEqual(['details', 'fields:all', 'related:task.policy_id']);
    const overview = itemsOf(page)[0].children;
    expect(overview.map((n: any) => n.type)).toEqual(['record:details']);
    expect(overview[0].properties.sections).toEqual([]);
  });

  it('the layout reads the field tabs as their own column; they count as other tabs for the pin', () => {
    expect(recordPageColumnOfTab('fields:content')).toBe('fields');
    expect(recordPageColumnOfTab('fields:')).toBeNull();
    const def = { ...policy, fieldTabs: [{ key: 'content', groups: ['content', 'import'] }] };
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { hideDiscussion: true }))!;
    expect(columns).not.toBeNull();
    expect(columns.related).toEqual([]);
    expect(columns.fieldTabs!.map((t) => [t.id, t.groups])).toEqual([['fields:content', ['content', 'import']]]);
    // A field tab alone is an "other tab": the wide full page pins…
    expect(recordPagePinsDetails(1600, columns, true)).toBe(true);
    // …CONTROL: the same page without the tab has nothing to pin beside.
    const bare = buildDefaultPageColumns(buildDefaultPageSchema(policy, { hideDiscussion: true }))!;
    expect(recordPagePinsDetails(1600, bare, true)).toBe(false);
  });

  it('a cited field opens the field tab that holds its group; an overview field opens none', () => {
    const def = { ...policy, fieldTabs: [{ key: 'content', groups: ['content', 'import'] }] };
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(def, { hideDiscussion: true }))!;
    expect(fieldTabIdOfField(columns, def, 'source_file')).toBe('fields:content');
    expect(fieldTabIdOfField(columns, def, 'body')).toBe('fields:content');
    expect(fieldTabIdOfField(columns, def, 'owner')).toBeNull();
    expect(fieldTabIdOfField(columns, def, 'name')).toBeNull();
    expect(fieldTabIdOfField(columns, def, 'no_such_field')).toBeNull();
  });
});
