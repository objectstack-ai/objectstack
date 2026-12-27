// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `findRestrictingReferences` answers what the delete itself refuses for: each
 * relation is judged beside a real `delete()` of the same row on SQLite.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, findRestrictingReferences } from '@objectstack/objectql';

const SYSTEM = { isSystem: true } as never;
const text = (name: string) => ({ name, label: name, type: 'text' });

let driver: SqlDriver | undefined;
afterEach(async () => { await driver?.disconnect(); driver = undefined; });

/** Parents p1 and p2, and one child that references p1 through `ref`, written by `link`. */
async function engineWith(ref: Record<string, unknown>, link: unknown) {
  const ql = new ObjectQL();
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql.registerDriver(driver, true);
  await ql.init();
  ql.registry.registerObject({ name: 'parent', label: 'Parent', fields: { title: text('title') }, systemFields: false } as never);
  ql.registry.registerObject({
    name: 'child', label: 'Child', systemFields: false,
    fields: { title: text('title'), ref: { name: 'ref', label: 'Ref', type: 'lookup', reference: 'parent', ...ref } },
  } as never);
  await ql.syncSchemas();
  for (const id of ['p1', 'p2']) await ql.insert('parent', { id, title: id }, { context: SYSTEM });
  await ql.insert('child', { id: 'c1', title: 'c1', ref: link }, { context: SYSTEM });
  return ql;
}

describe('findRestrictingReferences', () => {
  it.each([
    ['restrict', { deleteBehavior: 'restrict' }, 'p1', true],
    ['set_null on an optional field', { deleteBehavior: 'set_null' }, 'p1', false],
    ['set_null on a required field', { deleteBehavior: 'set_null', required: true }, 'p1', true],
    ['cascade', { deleteBehavior: 'cascade' }, 'p1', false],
    ['a required multi-value field the removal empties', { deleteBehavior: 'set_null', required: true, multiple: true }, ['p1'], true],
    ['a required multi-value field with another member', { deleteBehavior: 'set_null', required: true, multiple: true }, ['p1', 'p2'], false],
  ])('%s: answers as the delete does', async (_name, ref, link, refuses) => {
    const ql = await engineWith(ref, link);
    const found = await findRestrictingReferences(ql, 'parent', ['p1'], { context: SYSTEM, limit: 10 });
    expect(found).toEqual(refuses ? [{ id: 'p1', object: 'child', field: 'ref' }] : []);
    const deleted = await ql.delete('parent', { where: { id: 'p1' }, context: SYSTEM }).then(() => 'deleted', (e) => e.code);
    expect(deleted).toBe(refuses ? 'DELETE_RESTRICTED' : 'deleted');
  });

  it('names only the rows referenced, and no more than the limit', async () => {
    const ql = await engineWith({ deleteBehavior: 'restrict' }, 'p1');
    expect(await findRestrictingReferences(ql, 'parent', ['p2'], { context: SYSTEM, limit: 10 })).toEqual([]);
    await ql.insert('child', { id: 'c2', title: 'c2', ref: 'p2' }, { context: SYSTEM });
    expect(await findRestrictingReferences(ql, 'parent', ['p1', 'p2'], { context: SYSTEM, limit: 1 })).toHaveLength(1);
    expect(await findRestrictingReferences(ql, 'parent', ['p1', 'p2'], { context: SYSTEM, limit: 10 })).toHaveLength(2);
  });
});
