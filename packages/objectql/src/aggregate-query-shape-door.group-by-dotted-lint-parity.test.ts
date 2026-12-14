// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#38654] Parity pin: the engine's dotted `groupBy` door vs. the linter.
//
// A grid list view sends each `grouping.fields[].field` as one `groupBy`
// column of its group header query, and `assertGroupByTargetsAreStored`
// refuses a dotted name the object does not declare verbatim, whatever its
// head or its leaf (`INVALID_FIELD` / 400). `@objectstack/lint` may not import
// a runtime, so `validateListViewFieldRefs` asks the same condition of its own
// object graph. This file feeds ONE set of names to both and holds them to one
// answer, so a later edit to either side's condition fails here rather than as
// a view that validates and then opens on the engine's refusal.

import { describe, expect, it } from 'vitest';

import {
  LIST_VIEW_FIELD_DOTTED,
  LIST_VIEW_FIELD_UNKNOWN,
  validateListViewFieldRefs,
} from '@objectstack/lint';

import { assertGroupByTargetsAreStored } from './aggregate-query-shape-door.js';

const FIELDS: Record<string, Record<string, unknown>> = {
  title: { type: 'text', label: 'Title' },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  account: { type: 'lookup', reference: 'par_account', label: 'Account' },
  owners: { type: 'lookup', reference: 'par_account', multiple: true, label: 'Owners' },
  meta: { type: 'json', label: 'Meta' },
};

const OBJECTS = [
  { name: 'par_task', label: 'Task', fields: Object.entries(FIELDS).map(([name, def]) => ({ name, ...def })) },
  { name: 'par_account', label: 'Account', fields: [{ name: 'name', type: 'text', label: 'Name' }] },
];

/** What the engine's door answers for one `groupBy` name: the refusal's code and status, or `null`. */
const engine = (field: string): { code: unknown; status: unknown } | null => {
  try {
    assertGroupByTargetsAreStored('par_task', { fields: FIELDS }, [{ field }]);
    return null;
  } catch (err) {
    const e = err as { code?: unknown; status?: unknown };
    return { code: e.code, status: e.status };
  }
};

/** What the linter answers for the same name as a grid list view's grouping level. */
const lint = (field: string) =>
  validateListViewFieldRefs({
    name: 'parity',
    objects: OBJECTS,
    views: [{
      name: 'par_task',
      object: 'par_task',
      list: {
        name: 'all',
        type: 'grid',
        data: { provider: 'object', object: 'par_task' },
        columns: ['title'],
        grouping: { fields: [{ field }] },
      },
    }],
  }).filter((f) => f.path === 'views[0].list.grouping.fields[0].field');

describe('[#38654] a dotted grouping field: the engine door and the linter agree', () => {
  it.each([
    'account.name', // a text leaf through a single-valued relation
    'owners.name', // a path through a multi-valued relation
    'meta.x', // a path into a JSON-stored value
    'title.x', // a path under a scalar field
    'account.name.x', // two hops
    '.name', // [#38794] an empty head
  ])('`%s`: the engine refuses it, and so does the linter, as `list-view-field-dotted`', (field) => {
    expect(engine(field)).toEqual({ code: 'INVALID_FIELD', status: 400 });
    expect(lint(field).map((f) => [f.rule, f.severity])).toEqual([[LIST_VIEW_FIELD_DOTTED, 'error']]);
  });

  it('a head that resolves to nothing: the engine refuses it, and the linter reports the head as unknown', () => {
    expect(engine('par_task.status')).toEqual({ code: 'INVALID_FIELD', status: 400 });
    expect(lint('par_task.status').map((f) => [f.rule, f.severity])).toEqual([[LIST_VIEW_FIELD_UNKNOWN, 'error']]);
  });

  it.each(['status', 'account', 'title'])(
    'CONTROL — `%s`, a stored single-valued field: the engine groups by it, and the linter is quiet',
    (field) => {
      expect(engine(field)).toBeNull();
      expect(lint(field)).toEqual([]);
    },
  );
});
