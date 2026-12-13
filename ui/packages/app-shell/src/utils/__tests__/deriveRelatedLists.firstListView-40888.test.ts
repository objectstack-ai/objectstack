/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * views and no default view item now orders its related lists by the first
 * view's sort.
 */

import { describe, it, expect } from 'vitest';
import { deriveRelatedLists } from '../deriveRelatedLists';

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

  it('COUNTER-PROBE — a first view with no sort gives no sort; a later view is never read', () => {
    const child = line({ plain: { type: 'grid' }, by_seq: { sort: [{ field: 'seq', order: 'asc' as const }] } });
    expect('sort' in deriveRelatedLists(project, [project, child])[0]).toBe(false);
    for (const listViews of [undefined, {}]) {
      expect('sort' in deriveRelatedLists(project, [project, line(listViews)])[0]).toBe(false);
    }
  });
});
