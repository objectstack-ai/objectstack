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

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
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
const MASTER = {
  name: 'rest_invoice_46967', label: 'Invoice', tenancy: { enabled: false },
  fields: { status: { name: 'status', type: 'text' as const }, hold: { name: 'hold', type: 'text' as const } },
};
const DUES = {
  name: 'rest_dues_46967', label: 'Dues', tenancy: { enabled: false },
  fields: {
    title: { name: 'title', type: 'text' as const },
    invoice: { name: 'invoice', type: 'master_detail' as const, reference: MASTER.name, readonlyWhen: cel('record.title == "pinned"') },
    locked: { name: 'locked', type: 'number' as const, readonlyWhen: cel('record.title == "closed"') },
    billed: { name: 'billed', type: 'number' as const, readonlyWhen: cel('parent.status == "paid"') },
    // Locked by a value the update computes.
    capped: { name: 'capped', type: 'number' as const, readonlyWhen: cel('record.dues > 40') },
    // Cannot be evaluated on a title that is no number.
    broken: { name: 'broken', type: 'number' as const, readonlyWhen: cel('int(record.title) > 3') },
    // Locks that read "is it blank", which a hidden value would answer too, and do not fault.
    hold: { name: 'hold', type: 'text' as const },
    which: { name: 'which', type: 'text' as const },
    echo: { name: 'echo', type: 'text' as const, expression: cel('record.hold') },
    by_row: { name: 'by_row', type: 'number' as const, readonlyWhen: cel('record.hold == null') },
    by_previous: { name: 'by_previous', type: 'number' as const, readonlyWhen: cel('previous.hold != "x"') },
    by_header: { name: 'by_header', type: 'number' as const, readonlyWhen: cel('parent.hold == null') },
    by_computed: { name: 'by_computed', type: 'number' as const, readonlyWhen: cel('record.echo == null') },
    by_key: { name: 'by_key', type: 'number' as const, readonlyWhen: cel('record[record.which] == null') },
    by_lock: { name: 'by_lock', type: 'number' as const, readonlyWhen: cel('record.by_row == 2') },
    both: { name: 'both', type: 'number' as const, readonly: true, readonlyWhen: cel('record.title == "closed"') },
    dues: { name: 'dues', type: 'number' as const, max: 50, expression: cel('coalesce(record.locked, 0) + coalesce(record.billed, 0)') },
  },
};
const OBJECTS = [TAGGED, MASTER, DUES];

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

  describe('[#46967] validate() and an input a readonlyWhen lock takes out', () => {
    beforeEach(async () => {
      await engine.insert(MASTER.name, [{ id: 'paid', status: 'paid' }, { id: 'open', status: 'open' }] as never, SYS);
    });
    const event = (reason: string, ...fields: string[]) => ({ object: DUES.name, fields, reason });

    it.each<[string, Row, Row, { said: string; drops: unknown[] }]>([
      ['a lock that holds: the edit saves without the input', { title: 'closed', locked: 10 }, { locked: 90 }, { said: 'saved', drops: [event('readonly_when', 'locked')] }],
      ['a lock that does not hold: the limit is judged', { title: 'new', locked: 10 }, { locked: 90 }, { said: 'dues:max_value', drops: [] }],
      ['a lock the same edit opens still holds', { title: 'closed', locked: 10 }, { title: 'new', locked: 90 }, { said: 'saved', drops: [event('readonly_when', 'locked')] }],
      ['the header locks the line', { invoice: 'paid', billed: 10 }, { billed: 90 }, { said: 'saved', drops: [event('readonly_when', 'billed')] }],
      ['the header does not', { invoice: 'open', billed: 10 }, { billed: 90 }, { said: 'dues:max_value', drops: [] }],
      ['the header the line leaves', { invoice: 'paid', billed: 10 }, { invoice: 'open', billed: 90 }, { said: 'saved', drops: [event('readonly_when', 'billed')] }],
      ['the header the line moves to', { invoice: 'open', billed: 10 }, { invoice: 'paid', billed: 90 }, { said: 'saved', drops: [event('readonly_when', 'billed')] }],
      ['a header the line may not move to', { title: 'pinned', invoice: 'open', billed: 10 }, { invoice: 'paid', billed: 90 }, { said: 'dues:max_value', drops: [] }],
      ['a lock that reads a value the edit computes', { title: 'new', locked: 10 }, { locked: 45, capped: 7 }, { said: 'saved', drops: [event('readonly_when', 'capped')] }],
      ['a lock that cannot be evaluated refuses the edit, whatever else is wrong', { title: 'new', locked: 10 }, { broken: 1, locked: 90 }, { said: 'broken:rule_violation', drops: [] }],
    ])('%s', async (_name, stored, edit, answer) => {
      await engine.insert(DUES.name, { id: 'd1', ...stored } as never, SYS);
      const asked = await preview(DUES.name, { id: 'd1', ...edit });
      expect(await update(DUES.name, { id: 'd1', ...edit })).toEqual(answer);
      expect(asked).toEqual(answer);
    });

    it('a field that is read-only as well is named once, for the reason the update names', async () => {
      await engine.insert(DUES.name, { id: 'd1', title: 'closed', both: 1 } as never, SYS);
      const person = { context: { userId: 'u1' } };
      const asked = await preview(DUES.name, { id: 'd1', both: 2 }, person);
      expect(asked).toEqual({ said: 'saved', drops: [event('readonly_when', 'both')] });
      expect(await update(DUES.name, { id: 'd1', both: 2 }, person)).toEqual(asked);
    });

    describe('a stored value the caller is not served', () => {
      const clerk = { context: { userId: 'clerk' } };
      let hidden: string[] = [];
      beforeEach(() => {
        hidden = ['hold'];
        for (const object of [DUES.name, MASTER.name]) {
          engine.registerHook('afterFind', async (ctx: any) => {
            if (ctx.session?.userId !== 'clerk') return;
            for (const row of [ctx.result].flat()) for (const name of hidden) if (row) delete row[name];
          }, { object, packageId: 'clerk-view' });
        }
      });
      afterEach(() => { engine.unregisterHooksByPackage('clerk-view'); });

      // Each lock is judged by the update on the value itself: blank on d1, 'x' on d2. The preview answers both alike.
      it.each<[string, Row]>([
        ['the stored row', { by_row: 2 }],
        ['the stored row, as previous', { by_previous: 2 }],
        ['the stored row, a value sent over it', { hold: 'y', by_row: 2 }],
        ['the header', { by_header: 2 }],
        ['the header landed on and the one left', { invoice: 'paid', by_header: 2 }],
        ['a computed field whose input is hidden', { by_computed: 2 }],
        ['a predicate whose reads cannot be listed', { by_key: 2 }],
        ['a field whose own lock is not judged', { by_row: 2, by_lock: 2 }],
      ])('leaves the lock unjudged: %s', async (_name, edit) => {
        await engine.insert(MASTER.name, [{ id: 'blank', status: 'open' }, { id: 'set', status: 'open', hold: 'x' }] as never, SYS);
        await engine.insert(DUES.name, [
          { id: 'd1', title: 'new', which: 'hold', invoice: 'blank' }, { id: 'd2', title: 'new', which: 'hold', invoice: 'set', hold: 'x' },
        ] as never, SYS);
        for (const id of ['d1', 'd2']) expect(await preview(DUES.name, { id, ...edit }, clerk), id).toEqual({ said: 'saved', drops: [] });
      });

      it('judges every lock that reads none of it, and answers a fault of one as the update does', async () => {
        await engine.insert(DUES.name, { id: 'd1', title: 'closed', locked: 1, hold: 'x' } as never, SYS);
        const asked = await preview(DUES.name, { id: 'd1', locked: 90, by_row: 2 }, clerk);
        expect(asked).toEqual({ said: 'saved', drops: [event('readonly_when', 'locked')] });
        expect(await update(DUES.name, { id: 'd1', locked: 90, by_row: 2 }, clerk)).toEqual(asked);
        expect((await preview(DUES.name, { id: 'd1', broken: 2 }, clerk)).said).toBe('broken:rule_violation');
      });

      it('the link itself', async () => {
        hidden = ['invoice'];
        await engine.insert(DUES.name, [{ id: 'd1', title: 'new', invoice: 'paid' }, { id: 'd2', title: 'new', invoice: 'open' }, { id: 'd3', title: 'pinned', invoice: 'open' }] as never, SYS);
        for (const id of ['d1', 'd2']) expect(await preview(DUES.name, { id, billed: 1 }, clerk), id).toEqual({ said: 'saved', drops: [] });
        // A patch that names the link leaves a header nobody can name: the lock holds, as in the update.
        const asked = await preview(DUES.name, { id: 'd2', invoice: 'open', billed: 90 }, clerk);
        expect(asked).toEqual({ said: 'saved', drops: [event('readonly_when', 'billed')] });
        expect(await update(DUES.name, { id: 'd2', invoice: 'open', billed: 90 }, clerk)).toEqual(asked);
        // A link its own lock keeps: the header is the stored one again.
        const kept = await preview(DUES.name, { id: 'd3', invoice: 'paid', billed: 1 }, clerk);
        expect(kept).toEqual({ said: 'saved', drops: [event('readonly_when', 'invoice')] });
        expect(await update(DUES.name, { id: 'd3', invoice: 'paid', billed: 1 }, clerk)).toEqual(kept);
      });
    });

    it('several rows, each with its own stored row and header', async () => {
      await engine.insert(DUES.name, [
        { id: 'd1', title: 'closed', locked: 1 }, { id: 'd2', title: 'new', locked: 1 }, { id: 'd3', invoice: 'paid', billed: 1 }, { id: 'd4', invoice: 'open', billed: 1 },
      ] as never, SYS);
      const edits = [{ id: 'd1', locked: 90 }, { id: 'd2', locked: 90 }, { id: 'd3', billed: 90 }, { id: 'd4', billed: 90 }];
      const { results } = await engine.validate(DUES.name, edits, { mode: 'update', ...(SYS as object) } as never);
      expect(results!.map((r) => r.valid)).toEqual([true, false, true, false]);
    });

    it('a create judges no lock', async () => {
      const { results } = await engine.validate(DUES.name, { title: 'closed', locked: 90 }, SYS);
      expect(said(results![0]!.errors)).toBe('dues:max_value');
    });
  });
});
