// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which places in a stored row rule, view or flow name a field the platform no
 * longer adds, judged on the object each place reads. The report and the boot
 * that use this are pinned in `protocol.stored-migration.test.ts` and
 * `protocol.load-meta-hydration-benign.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { formatRetiredFieldReferences, mayNameRetiredField, retiredFieldPlaces, storedRetiredFieldReferences, type ServedObjectsReader } from './stored-retired-fields.js';

const F = 'owning_business_unit_id';

const OBJECTS: Record<string, { name: string; fields: Record<string, unknown> }> = {
  task: { name: 'task', fields: { title: { type: 'text' }, visit: { type: 'lookup', reference: 'visit' }, account: { type: 'lookup', reference: 'account' } } },
  account: { name: 'account', fields: { title: { type: 'text' } } },
  /** Declares a field of the withdrawn name itself. */
  visit: { name: 'visit', fields: { [F]: { type: 'lookup', reference: 'sys_business_unit' }, task: { type: 'lookup', reference: 'task' } } },
};

function reader(names: string[] = Object.keys(OBJECTS)): ServedObjectsReader {
  return {
    getObject: (name) => (names.includes(name) ? OBJECTS[name] : undefined),
    getAllObjects: () => names.map((name) => OBJECTS[name]),
  };
}

/** `path object status` of every place found. */
function places(type: string, body: unknown, objects = reader(), name = 'doc'): string[] {
  return retiredFieldPlaces(type, name, body, objects).map((p) => `${p.path} ${p.object} ${p.status}`);
}

const rule = (object: string, using: unknown, check?: unknown) => ({ name: 'r', object, operation: 'all', using, check });
const cel = (source: string) => ({ dialect: 'cel', source });

describe('row rules', () => {
  it('names `using` and `check`, as text and as an expression envelope', () => {
    expect(places('permission', {
      rowLevelSecurity: [
        rule('task', `${F} in current_user.org_user_ids`, `record.${F} == current_user.id`),
        rule('task', cel(`${F} == current_user.id`), cel(`record['${F}'] == current_user.id`)),
      ],
    })).toEqual([
      'rowLevelSecurity[0].using task missing',
      'rowLevelSecurity[0].check task missing',
      'rowLevelSecurity[1].using.source task missing',
      'rowLevelSecurity[1].check.source task missing',
    ]);
  });

  it('reports nothing where the object declares the field, a longer name, a string or the signed-in user', () => {
    expect(places('permission', {
      rowLevelSecurity: [
        rule('visit', `${F} == current_user.id`),
        rule('task', `my_${F} == 1 || ${F}_old == 2`),
        rule('task', `title == '${F}'`),
        rule('task', `title == current_user.${F}`),
      ],
    })).toEqual([]);
  });

  it('follows a reference to the object it leads to', () => {
    expect(places('permission', {
      rowLevelSecurity: [rule('task', `account.${F} == 1`), rule('task', `record.visit.${F} == 1`)],
    })).toEqual(['rowLevelSecurity[0].using account missing']);
  });

  it('says an object it cannot resolve was not judged, never that it is clean', () => {
    expect(places('permission', { rowLevelSecurity: [rule('gone', `${F} == 1`)] }))
      .toEqual(['rowLevelSecurity[0].using gone unread']);
  });

  it('reports a rule over every object only when no object has the field', () => {
    const body = { rowLevelSecurity: [rule('*', `${F} == 1`)] };
    expect(places('permission', body)).toEqual([]);
    expect(places('permission', body, reader(['task', 'account']))).toEqual(['rowLevelSecurity[0].using * missing']);
  });

  it('reads the row condition of a field entry, and an object\'s default row scope', () => {
    expect(places('permission', { fields: { 'task.title': { readable: true, when: `record.${F} == 1` } } }))
      .toEqual(['fields.task.title.when task missing']);
    expect(places('object', { name: 'task', defaultRowScope: { using: `${F} == 1` } }))
      .toEqual(['defaultRowScope.using task missing']);
  });
});

describe('views', () => {
  const config = (object: string) => ({
    type: 'grid',
    label: F,
    data: { provider: 'object', object },
    columns: ['title', F, { field: F }],
    filter: [{ field: F, operator: 'is_not_null' }],
    sort: [{ field: F, order: 'asc' }],
    grouping: { fields: [{ field: F }] },
  });

  it('names columns, filter, sort and grouping, and leaves a label alone', () => {
    expect(places('view', { name: 'task.by_unit', object: 'task', viewKind: 'list', config: config('task') })).toEqual([
      'config.columns[1] task missing',
      'config.columns[2].field task missing',
      'config.filter[0].field task missing',
      'config.sort[0].field task missing',
      'config.grouping.fields[0].field task missing',
    ]);
  });

  it('reports nothing where the view\'s object declares the field', () => {
    expect(places('view', { name: 'visit.by_unit', object: 'visit', viewKind: 'list', config: config('visit') })).toEqual([]);
  });

  it('reads a view container by the object of its lists, and an object\'s own list views', () => {
    expect(places('view', { list: { data: { provider: 'object', object: 'task' }, columns: [F] } }))
      .toEqual(['list.columns[0] task missing']);
    expect(places('object', { name: 'task', listViews: { all: { columns: [F] } } }))
      .toEqual(['listViews.all.columns[0] task missing']);
  });
});

describe('flows', () => {
  const start = (config: Record<string, unknown> = {}) => ({ id: 'start', type: 'start', config });
  const flow = (...nodes: unknown[]) => ({ name: 'f', nodes, edges: [] });

  it('names the trigger condition, a query filter, a field write and an edge condition', () => {
    expect(places('flow', {
      ...flow(
        start({ objectName: 'task', condition: `record.${F} != null` }),
        { id: 'find', type: 'get_record', config: { objectName: 'task', filter: { [F]: 'x' }, outputVariable: 'found' } },
        { id: 'write', type: 'update_record', config: { objectName: 'task', filter: { id: '1' }, fields: { [F]: 'x' } } },
      ),
      edges: [{ id: 'e', source: 'find', target: 'write', condition: `found.${F} != null` }],
    })).toEqual([
      'nodes[0].config.condition task missing',
      `nodes[1].config.filter.${F} task missing`,
      `nodes[2].config.fields.${F} task missing`,
      'edges[0].condition task missing',
    ]);
  });

  it('judges each node on its own object, not on the trigger\'s', () => {
    expect(places('flow', flow(
      start({ objectName: 'task' }),
      { id: 'find', type: 'get_record', config: { objectName: 'visit', filter: { [F]: 'x' }, outputVariable: 'v' } },
      { id: 'say', type: 'notify', config: { message: `{v.${F}} {record.${F}}` } },
    ))).toEqual(['nodes[2].config.message task missing']);
  });

  it('knows the item of a loop over a list the flow read', () => {
    expect(places('flow', flow(
      start(),
      { id: 'find', type: 'get_record', config: { objectName: 'task', filter: {}, outputVariable: 'rows' } },
      { id: 'each', type: 'loop', config: { collection: '{rows}', iteratorVariable: 'one', body: { nodes: [
        { id: 'say', type: 'notify', config: { message: `{one.${F}}` } },
      ] } } },
    ))).toEqual(['nodes[2].config.body.nodes[0].config.message task missing']);
  });

  it('leaves a variable the flow declares under that name alone', () => {
    expect(places('flow', {
      ...flow(start({ objectName: 'task', condition: `${F} == 'x'` })),
      variables: [{ name: F, type: 'text' }],
    })).toEqual([]);
  });

  it('says a record whose object the flow does not name was not judged, whether or not an object has the field', () => {
    const body = flow(start({ condition: `record.${F} != null` }));
    expect(places('flow', body)).toEqual(['nodes[0].config.condition null unread']);
    expect(places('flow', body, reader(['task']))).toEqual(['nodes[0].config.condition null unread']);
  });
});

describe('the report of a place whose object could not be worked out', () => {
  const row = { id: 'r1', organizationId: null, packageId: null, state: 'active' as const };
  it.each([
    ['a row rule whose chain of references cannot be followed', 'permission', { rowLevelSecurity: [rule('task', `title.${F} == 1`)] }, 'rowLevelSecurity[0].using'],
    ['a flow that names no object', 'flow', { name: 'f', nodes: [{ id: 'start', type: 'start', config: { condition: `record.${F} != null` } }], edges: [] }, 'nodes[0].config.condition'],
  ])('words %s the same way, and blames no flow for it', (_case, type, body, path) => {
    const references = storedRetiredFieldReferences({ ...row, type, name: 'doc' }, body, reader());
    expect(references.map((r) => [r.path, r.object, r.status])).toEqual([[path, null, 'unread']]);
    const line = formatRetiredFieldReferences(references, () => '[env-wide]').find((l) => l.includes(path));
    expect(line).toContain(`\`${F}\` on a record whose object could not be worked out`);
    expect(line?.replace(`${type}/doc`, '')).not.toContain('flow');
  });
});

describe('mayNameRetiredField', () => {
  it('passes only a type that holds a rule, a view or a flow, and only when the text has the name', () => {
    expect(mayNameRetiredField('view', `{"columns":["${F}"]}`)).toBe(true);
    expect(mayNameRetiredField('view', { columns: [F] })).toBe(true);
    expect(mayNameRetiredField('view', '{"columns":["title"]}')).toBe(false);
    expect(mayNameRetiredField('dashboard', `{"x":"${F}"}`)).toBe(false);
    expect(mayNameRetiredField('view', null)).toBe(false);
  });
});
