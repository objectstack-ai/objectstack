// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two rules of the stored computed fields on an update, through a real
 * `ObjectQL` on SQLite:
 *
 *  - [#46958] a field that holds a list stores a list, whatever its expression
 *    gives, on a create and on every update; and a list with the same members
 *    is not a change.
 *  - [#46967] `validate()` takes out what a `readonlyWhen` lock takes out
 *    before it computes, so it gives the answer the update gives.
 *
 * The import's dry run over HTTP: `import-dry-run-computed-required-46079.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as never;
const cel = (source: string) => ({ dialect: 'cel' as const, source });
const options = ['a', 'b'].map((value) => ({ value, label: value.toUpperCase() }));

const TAGGED = {
  name: 'rest_tagged_46958', label: 'Tagged', tenancy: { enabled: false },
  fields: {
    title: { name: 'title', type: 'text' as const },
    kind: { name: 'kind', type: 'text' as const },
    other: { name: 'other', type: 'text' as const },
    // One value, a list, and a field that reads the list.
    tags: { name: 'tags', type: 'select' as const, multiple: true, options, expression: cel('record.kind') },
    pair: { name: 'pair', type: 'select' as const, multiple: true, options, expression: cel('[coalesce(record.kind, "a"), record.other]') },
    fixed: { name: 'fixed', type: 'select' as const, multiple: true, readonly: true, options, expression: cel('record.kind') },
    held: { name: 'held', type: 'number' as const, expression: cel('size(record.tags)') },
  },
};
const OBJECTS = [TAGGED];

describe('stored computed fields on an update', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  const statements: string[] = [];

  beforeAll(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine = new ObjectQL();
    engine.registerDriver(driver as never, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as never);
    await engine.syncSchemas();
    (driver as any).knex.on('query', (q: { sql: string }) => { if (/^\s*update/i.test(q.sql)) statements.push(q.sql); });
  });
  beforeEach(async () => {
    for (const { name } of [...OBJECTS].reverse()) await engine.delete(name, { where: { id: { $ne: '' } }, multi: true, ...(SYS as object) } as never);
  });
  afterAll(async () => {
    await engine?.destroy().catch(() => { /* already closed */ });
  });

  const read = async (object: string, id: string) => (await engine.findOne(object, { where: { id }, ...(SYS as object) } as never)) as Row;
  /** How the column is stored: the text in it, not what the driver parses it to. */
  const column = async (field: string, id: string) => {
    const rows: any = await driver.execute(`select cast(${field} as char) as v from ${TAGGED.name} where id = '${id}'`);
    return JSON.parse((rows.rows ?? rows)[0].v);
  };
  /** `saved`, or the findings the row is refused with. */
  const said = (fields: Array<{ field: string; code: string }>) => fields.map((f) => `${f.field}:${f.code}`).join();
  const update = async (object: string, data: Row, over: Row = {}) => {
    const drops: unknown[] = [];
    try {
      await engine.update(object, data, { ...(SYS as object), onFieldsDropped: (d: unknown) => drops.push(d), ...over } as never);
      return { said: 'saved', drops };
    } catch (err: any) {
      if (!err.fields) throw err;
      return { said: said(err.fields), drops: [] };
    }
  };
  const preview = async (object: string, data: Row, over: Row = {}) => {
    const { results } = await engine.validate(object, data, { mode: 'update', ...(SYS as object), ...over } as never);
    const [row] = results!;
    return { said: row!.valid ? 'saved' : said(row!.errors), drops: row!.droppedFields ?? [] };
  };

  describe('[#46958] a field that holds a list', () => {
    it('stores a list on a create and on every update', async () => {
      await engine.insert(TAGGED.name, [{ id: 't1', kind: 'a', other: 'b' }, { id: 't2', kind: 'a', other: 'b' }] as never, SYS);
      expect(await read(TAGGED.name, 't1')).toMatchObject({ tags: ['a'], pair: ['a', 'b'], fixed: ['a'], held: 1 });

      await engine.update(TAGGED.name, { id: 't1', kind: 'b' } as never, SYS);
      expect(await read(TAGGED.name, 't1')).toMatchObject({ tags: ['b'], pair: ['b', 'b'], fixed: ['b'], held: 1 });
      for (const field of ['tags', 'pair', 'fixed']) expect(Array.isArray(await column(field, 't1')), field).toBe(true);

      await engine.update(TAGGED.name, { kind: 'b' } as never, { where: { kind: 'a' }, multi: true, ...(SYS as object) } as never);
      expect(await read(TAGGED.name, 't2')).toMatchObject({ tags: ['b'], pair: ['b', 'b'], fixed: ['b'], held: 1 });
      expect(await column('tags', 't2')).toEqual(['b']);

      await engine.update(TAGGED.name, { id: 't1', kind: null, other: 'a' } as never, SYS);
      expect((await read(TAGGED.name, 't1')).tags).toBeNull();
    });

    it('a list with the same members is no change', async () => {
      await engine.insert(TAGGED.name, { id: 't1', kind: 'a', other: 'b' } as never, SYS);
      statements.length = 0;
      expect(await update(TAGGED.name, { id: 't1', title: 'x' })).toEqual({ said: 'saved', drops: [] });
      expect(await update(TAGGED.name, { title: 'y' }, { where: { id: { $in: ['t1'] } }, multi: true })).toEqual({ said: 'saved', drops: [] });
      expect(statements).toHaveLength(2);
      for (const sql of statements) expect(sql).not.toMatch(/tags|pair|fixed/);
    });

    it('a sent value that is the computed one, as a list or bare, is not reported as replaced', async () => {
      await engine.insert(TAGGED.name, { id: 't1', kind: 'a', other: 'b' } as never, SYS);
      for (const tags of [['a'], 'a']) {
        expect(await update(TAGGED.name, { id: 't1', tags, pair: ['a', 'b'] }, { strictReadonlyWrites: true })).toEqual({ said: 'saved', drops: [] });
        expect(await preview(TAGGED.name, { id: 't1', tags, pair: ['a', 'b'] })).toEqual({ said: 'saved', drops: [] });
      }
      const replaced = [{ object: TAGGED.name, fields: ['tags'], reason: 'stored_expression' }];
      expect((await update(TAGGED.name, { id: 't1', tags: ['b'] })).drops).toEqual(replaced);
      expect((await preview(TAGGED.name, { id: 't1', tags: ['b'] })).drops).toEqual(replaced);
    });

    it('a stored option outside the list leaves the row open to an edit of another field', async () => {
      await engine.insert(TAGGED.name, { id: 't1', kind: 'a', other: 'b' } as never, SYS);
      // As a row written before the option left the list.
      await driver.update(TAGGED.name, 't1', { kind: 'z', tags: ['z'], pair: ['z', 'b'], fixed: ['z'] });
      expect(await preview(TAGGED.name, { id: 't1', title: 'x' })).toEqual({ said: 'saved', drops: [] });
      expect(await update(TAGGED.name, { id: 't1', title: 'x' })).toEqual({ said: 'saved', drops: [] });
      for (const answer of [await preview(TAGGED.name, { id: 't1', kind: 'y' }), await update(TAGGED.name, { id: 't1', kind: 'y' })]) {
        expect(answer.said).toBe('tags:invalid_option,pair:invalid_option');
      }
    });

    it('a value an earlier update stored bare becomes a list on the next edit', async () => {
      await engine.insert(TAGGED.name, { id: 't1', kind: 'a', other: 'b' } as never, SYS);
      await driver.execute(`update ${TAGGED.name} set kind = 'z', tags = '"z"', pair = '["z","b"]' where id = 't1'`);
      expect(await preview(TAGGED.name, { id: 't1', title: 'x' })).toEqual({ said: 'saved', drops: [] });
      expect(await update(TAGGED.name, { id: 't1', title: 'x' })).toEqual({ said: 'saved', drops: [] });
      expect(await column('tags', 't1')).toEqual(['z']);
    });
  });
});
