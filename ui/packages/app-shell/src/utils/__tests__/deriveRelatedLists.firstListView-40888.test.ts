/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40888 (ruling 7662341675) — a derived related list inherits the
 * child's DEFAULT list view sort, and with no view item flagged `isDefault`
 * merged onto the child (`list`), the default is the child's FIRST declared
 * `listViews` entry, as `@objectstack/spec`'s `relatedList` describe states.
 * An object's inline `listViews` can carry no `isDefault`, so before this an
 * object declaring only inline views (`sys_task`) ordered no related list.
 *
 * This applies to every child, not only record pointers: a child with inline
 * views and no default view item now orders its related lists by its own
 * first inline view's sort. A served view item that is not the default (a
 * view a tenant saved and shared) is merged ahead of the inline views but is
 * passed over; it is read only when the object declares no inline view.
 */

import { describe, it, expect } from 'vitest';
import { deriveRelatedLists } from '../deriveRelatedLists';
import { mergeViewsIntoObjects } from '../../providers/MetadataProvider';

const project = { name: 'project', label: 'Project', fields: {} };

/** Mirrors `sys_task`'s shipped view order: the default first, then the filtered ones. */
const sysTask = (extra: Record<string, unknown> = {}) => ({
  name: 'sys_task',
  label: 'Task',
  fields: {
    title: { type: 'text' },
    due_at: { type: 'datetime' },
    object_name: { type: 'text' },
    record_id: { type: 'text', referenceVia: 'object_name' },
  },
  listViews: {
    by_due_date: { type: 'grid', sort: [{ field: 'due_at', order: 'asc' as const }] },
    assigned_to_me: { type: 'grid', sort: [{ field: 'due_at', order: 'asc' as const }] },
    created_by_me: { type: 'grid', sort: [{ field: 'created_at', order: 'desc' as const }] },
    all: { type: 'kanban' },
  },
  ...extra,
});

const line = (listViews?: Record<string, unknown>, list?: unknown) => ({
  name: 'line',
  label: 'Line',
  fields: { seq: { type: 'number' }, project: { type: 'lookup', reference: 'project' } },
  ...(listViews ? { listViews } : {}),
  ...(list ? { list } : {}),
});

describe('deriveRelatedLists — the first declared list view is the default (objectstack#40888)', () => {
  it("a record page's Tasks tab rows inherit due_at ascending from sys_task's first view", () => {
    const parent = { ...project, relatedLists: ['sys_task'] };
    const [tasks] = deriveRelatedLists(parent, [parent, sysTask()]);
    expect(tasks.childObject).toBe('sys_task');
    expect(tasks.sort).toEqual([{ field: 'due_at', order: 'asc' as const }]);
  });

  it('reads the FIRST view, not a later one: reordering the views changes the order', () => {
    const reordered = sysTask({
      listViews: {
        created_by_me: { type: 'grid', sort: [{ field: 'created_at', order: 'desc' as const }] },
        by_due_date: { type: 'grid', sort: [{ field: 'due_at', order: 'asc' as const }] },
      },
    });
    const parent = { ...project, relatedLists: ['sys_task'] };
    expect(deriveRelatedLists(parent, [parent, reordered])[0].sort).toEqual([{ field: 'created_at', order: 'desc' as const }]);
  });

  it('applies to an ordinary FK child too (the behaviour change for every child with inline views)', () => {
    const out = deriveRelatedLists(project, [project, line({ by_seq: { sort: [{ field: 'seq', order: 'asc' as const }] } })]);
    expect(out[0].sort).toEqual([{ field: 'seq', order: 'asc' as const }]);
  });

  it('a merged default view item (list) still wins over the first declared view', () => {
    const child = line({ by_seq: { sort: [{ field: 'seq', order: 'asc' as const }] } }, { sort: [{ field: 'seq', order: 'desc' as const }] });
    expect(deriveRelatedLists(project, [project, child])[0].sort).toEqual([{ field: 'seq', order: 'desc' as const }]);
  });

  it("a tenant's shared, non-default view item does not take over: the object's own first view still orders the tab", () => {
    // Served view items merge AFTER the object's inline views when none of them is
    // the default (`mergeViewsIntoObjects`), each stamped `isDefault`.
    const shared = {
      name: 'sys_task.overdue_shared',
      object: 'sys_task',
      viewKind: 'list',
      label: 'Overdue (shared)',
      config: { type: 'grid', data: { provider: 'object', object: 'sys_task' }, sort: [{ field: 'created_at', order: 'desc' as const }] },
    };
    const [merged] = mergeViewsIntoObjects([sysTask()], [shared]);
    expect(Object.keys(merged.listViews)[0]).toBe('by_due_date');
    expect(Object.keys(merged.listViews)).toContain('sys_task.overdue_shared');
    expect(merged.list).toBeUndefined();
    const parent = { ...project, relatedLists: ['sys_task'] };
    expect(deriveRelatedLists(parent, [parent, merged])[0].sort).toEqual([{ field: 'due_at', order: 'asc' }]);
  });

  it('a served view item flagged isDefault still wins over the inline views', () => {
    const chosen = {
      name: 'sys_task.mine_default',
      object: 'sys_task',
      viewKind: 'list',
      isDefault: true,
      config: { type: 'grid', data: { provider: 'object', object: 'sys_task' }, sort: [{ field: 'title', order: 'asc' as const }] },
    };
    const [merged] = mergeViewsIntoObjects([sysTask()], [chosen]);
    const parent = { ...project, relatedLists: ['sys_task'] };
    expect(deriveRelatedLists(parent, [parent, merged])[0].sort).toEqual([{ field: 'title', order: 'asc' }]);
  });

  it('with no inline views, the first served item is read', () => {
    const served = { sys_x: { name: 'line.x', isDefault: false, sort: [{ field: 'seq', order: 'desc' as const }] } };
    expect(deriveRelatedLists(project, [project, line(served)])[0].sort).toEqual([{ field: 'seq', order: 'desc' }]);
  });

  it('COUNTER-PROBE — a first view with no sort gives no sort; a later view is never read', () => {
    const child = line({ plain: { type: 'grid' }, by_seq: { sort: [{ field: 'seq', order: 'asc' as const }] } });
    expect('sort' in deriveRelatedLists(project, [project, child])[0]).toBe(false);
    for (const listViews of [undefined, {}]) {
      expect('sort' in deriveRelatedLists(project, [project, line(listViews)])[0]).toBe(false);
    }
  });
});
