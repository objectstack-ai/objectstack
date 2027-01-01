// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] New rows of a table whose key the database makes. They carry no id
 * of ours, so nothing can tell a stored row from another one: each is sent
 * once, and a row the database never confirmed is reported as such.
 */

import { describe, expect, it, vi } from 'vitest';
import type { ExportFieldMeta } from './import-field-meta.js';
import { runImport, type ImportProtocolLike, type RunImportOptions } from './import-runner';

type Row = Record<string, unknown>;
type CreateArgs = Parameters<ImportProtocolLike['createData']>[0];

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const metaMap = new Map<string, ExportFieldMeta>([['id', { name: 'id', type: 'text' }], ['name', { name: 'name', type: 'text' }]]);

/** A table that numbers its rows. `fail` answers a row after the table did, or did not, take it. */
function numbering(opts: { makesKey?: ImportProtocolLike['databaseMakesKey'] | false; fail?: (row: Row) => { stored: boolean; error: unknown } | undefined } = {}) {
  const stored: Row[] = [];
  const singles: Row[] = [];
  const batches: Row[][] = [];
  const take = (row: Row): Row => {
    const failure = opts.fail?.(row);
    const record = { ...row, id: row.id ?? stored.length + 1 };
    if (failure?.stored !== false) stored.push(record);
    if (failure) throw failure.error;
    return record;
  };
  const p: ImportProtocolLike = {
    findData: vi.fn(async () => []),
    updateData: vi.fn(async () => ({})),
    createData: async (args: CreateArgs) => {
      singles.push({ ...args.data });
      return { record: take(args.data) };
    },
    // Its presence is what turns the batches on; the runner prefers `insertManyData`.
    createManyData: async () => { throw new Error('insertManyData is the batch door under test'); },
    insertManyData: async (args) => {
      batches.push(args.records.map((row) => ({ ...row })));
      return { outcomes: args.records.map((row) => ({ ok: true, record: take(row) })) };
    },
    ...(opts.makesKey === false ? {} : { databaseMakesKey: opts.makesKey ?? vi.fn(async () => true) }),
  };
  return { p, stored, singles, batches };
}

const run = (p: ImportProtocolLike, rows: Row[], extra: Partial<RunImportOptions> = {}) => runImport({
  p, objectName: 'order', metaMap, rows, writeMode: 'insert', matchFields: [], dryRun: false, runAutomations: false,
  trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false, ...extra,
});
const names = (rows: Row[]) => rows.map((row) => row.name);
const lost = () => new Error('Connection terminated unexpectedly');

describe('[#44981] rows whose key the database makes', () => {
  it('are sent without an id, and the result names the key the database gave', async () => {
    const { p, singles, batches } = numbering();
    const summary = await run(p, [{ name: 'a' }, { id: '', name: 'b' }]);
    expect(singles).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(batches).toEqual([]);
    expect(summary).toMatchObject({ created: 2, errors: 0 });
    expect(summary.results).toEqual([
      { row: 1, ok: true, action: 'created', id: '1' }, { row: 2, ok: true, action: 'created', id: '2' },
    ]);
  });

  it.each([
    ['stored', true, lost()],
    ['not stored', false, lost()],
    ['a dropped MySQL connection', true, Object.assign(new Error('Connection lost: The server closed the connection.'), { code: 'PROTOCOL_CONNECTION_LOST' })],
    // knex puts the statement and its values before the diagnostic (#45487 review).
    ['a row that says "invalid", through knex', true, new Error("insert into `order` (`name`) values ('an invalid - required, unique code') - Connection terminated unexpectedly")],
    ...['duplicate entry', 'unique constraint failed: order.name', "unknown column 'x'", "column 'x' cannot be null"].map((words): [string, boolean, Error] =>
      [`a row that says "${words}", through knex`, true, new Error(`insert into \`order\` (\`name\`) values ('${words}') - Connection lost: The server closed the connection.`)]),
    ["a row that says the object's name, beside a column of notes", true, new Error("insert into `order` (`name`, `notes`) values ('order', NULL) - Connection lost: The server closed the connection.")],
    ['the engine read it as a duplicate', true, Object.assign(new Error('A record with this value already exists.'), { name: 'DuplicateRecordError', code: 'DUPLICATE_RECORD', status: 409, cause: lost() })],
    ['the engine read it as an empty required field', true, Object.assign(new Error('name is required'), { name: 'ValidationError', code: 'VALIDATION_FAILED', fields: [], cause: lost() })],
    ['the same with a code alone', true, Object.assign(new Error('insert into "order" ("name") values (\'a duplicate\') - read ECONNRESET'), { code: 'ECONNRESET' })],
    ['a dropped SQL Server connection', true, Object.assign(new Error('insert into [order] ([name]) values (@p0) - Connection lost - read ECONNRESET'), { code: 'ESOCKET' })],
    ['a PostgreSQL session that was ended', true, Object.assign(new Error('insert into "order" ("name") values ($1) - terminating connection due to administrator command'), { code: '57P01' })],
    ['a dropped Oracle connection', true, new Error('NJS-500: connection to the Oracle Database was broken')],
    ['an Oracle session that ended', true, new Error('ORA-03113: end-of-file on communication channel')],
  ])('a lost answer (%s) is not sent again, and the row says it may be stored', async (_label, wasStored, error) => {
    const { p, stored, singles } = numbering({ fail: (row) => (row.name === 'b' ? { stored: wasStored, error } : undefined) });
    const summary = await run(p, [{ name: 'a' }, { name: 'b' }, { name: 'c' }]);
    expect(names(singles)).toEqual(['a', 'b', 'c']);
    expect(names(stored)).toEqual(wasStored ? ['a', 'b', 'c'] : ['a', 'c']);
    expect(summary).toMatchObject({ created: 2, errors: 1 });
    expect(summary.results[1]).toEqual({
      row: 2, ok: false, action: 'failed', code: 'IMPORT_ROW_OUTCOME_UNKNOWN',
      error: 'The database makes the id of a new record itself, and it did not confirm that this row was stored, so it may be stored or not: look for the record before you import the row again',
    });
  });

  it('the sentence comes in the language of the import', async () => {
    const { p } = numbering({ fail: () => ({ stored: true, error: lost() }) });
    const summary = await run(p, [{ name: 'a' }], { context: { locale: 'zh-CN' } as never });
    expect(summary.results[0]!.error).toContain('可能已经存入,也可能没有');
  });

  it('a refusal keeps its own reason, also one whose text speaks of a timeout', async () => {
    const refusal = Object.assign(new Error('The timeout field is out of its limits'), { code: 'VALIDATION_FAILED', status: 400 });
    const { p, singles } = numbering({ fail: () => ({ stored: false, error: refusal }) });
    const summary = await run(p, [{ name: 'a' }]);
    expect(singles).toHaveLength(1);
    expect(summary.results[0]).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['the door does not name', "Data too long for column 'name' at row 1", 'ER_DATA_TOO_LONG'],
    ['the door names', "Duplicate entry 'x' for key 'order.name'", 'ER_DUP_ENTRY'],
  ])('a refusal %s is not a lost answer because the row speaks of a timeout', async (_label, diagnostic, code) => {
    const name = 'connection reset, timeout';
    const error = Object.assign(new Error(`insert into \`order\` (\`name\`) values ('${name}') - ${diagnostic}`), { code });
    const { p } = numbering({ fail: () => ({ stored: false, error }) });
    const summary = await run(p, [{ name }]);
    expect(summary.results[0]!.ok).toBe(false);
    expect(summary.results[0]!.code).not.toBe('IMPORT_ROW_OUTCOME_UNKNOWN');
  });

  it('a thrown text fails its row, and the import goes on', async () => {
    const { p } = numbering({ fail: (row) => (row.name === 'a' ? { stored: false, error: 'insert into `order` - Connection lost' } : undefined) });
    expect(await run(p, [{ name: 'a' }, { name: 'b' }])).toMatchObject({ created: 1, errors: 1 });
  });

  it('a row that brings its own id goes the usual way, beside the others', async () => {
    const { p, singles, batches } = numbering();
    const summary = await run(p, [{ name: 'a' }, { id: '70', name: 'b' }, { name: 'c' }]);
    expect(names(singles)).toEqual(['a', 'c']);
    expect(batches).toEqual([[{ id: '70', name: 'b' }]]);
    expect(summary.results.map(({ row, ok }) => [row, ok])).toEqual([[1, true], [2, true], [3, true]]);
    expect(summary.results[1]!.id).toBe('70');
  });

  it('the undo log holds the keys, and the caller hears that a batch has rows it cannot name', async () => {
    const { p } = numbering();
    const onBeforeCreate = vi.fn();
    const summary = await run(p, [{ name: 'a' }, { name: 'b' }], { captureUndo: true, onBeforeCreate });
    expect(onBeforeCreate.mock.calls).toEqual([[[], true]]);
    expect(summary.undoLog?.created).toEqual(['1', '2']);
  });

  it('a stop is heard between two rows', async () => {
    const { p, singles } = numbering();
    const summary = await run(p, [{ name: 'a' }, { name: 'b' }, { name: 'c' }], { shouldStop: () => singles.length >= 1 });
    expect(names(singles)).toEqual(['a']);
    expect(summary).toMatchObject({ created: 1, cancelled: true });
  });
});

describe('[#44981] every other table', () => {
  it.each([
    ['answers no', vi.fn(async () => false)],
    ['cannot be asked', vi.fn(async () => { throw new Error('no catalog'); })],
    ['has no such question', false as const],
  ])('a database that %s takes the ids made here, in a batch', async (_label, makesKey) => {
    const { p, singles, batches } = numbering({ makesKey });
    await run(p, [{ name: 'a' }, { name: 'b' }]);
    expect(singles).toEqual([]);
    expect(batches).toHaveLength(1);
    for (const row of batches[0]!) expect(row.id).toMatch(UUID);
  });

  it('is not asked when every row brings its id, nor by a dry run', async () => {
    const makesKey = vi.fn(async () => true);
    const { p } = numbering({ makesKey });
    await run(p, [{ id: '1', name: 'a' }]);
    await run(p, [{ name: 'a' }], { dryRun: true });
    expect(makesKey).not.toHaveBeenCalled();
  });
});

describe('[#46593] rows that owe their key', () => {
  const declares = (item: unknown): Partial<ImportProtocolLike> => ({ getMetaItem: vi.fn(async () => ({ item })) as never });
  const owing = { name: 'order', external: { remoteName: 'orders' }, fields: { id: { type: 'text', required: true }, name: { type: 'text' } } };

  it('get none made up, so the engine can refuse them by the field', async () => {
    const makesKey = vi.fn(async () => false);
    const { p, singles, stored } = numbering({
      makesKey,
      fail: (row) => (row.id ? undefined : { stored: false, error: Object.assign(new Error('Order No is required'), { code: 'VALIDATION_FAILED', fields: [{ field: 'id', code: 'required', message: 'Order No is required' }] }) }),
    });
    const summary = await run({ ...p, ...declares(owing) }, [{ name: 'a' }, { id: 'A-2', name: 'b' }]);
    expect(singles).toContainEqual({ name: 'a' });
    expect(stored).toEqual([{ id: 'A-2', name: 'b' }]);
    expect(summary).toMatchObject({ created: 1, errors: 1 });
    expect(summary.results[0]).toMatchObject({ row: 1, ok: false, field: 'id', code: 'required' });
  });

  it.each<[string, unknown]>([
    ['an external object that does not require it', { ...owing, fields: { ...owing.fields, id: { type: 'text' } } }],
    ['an external object whose id the platform writes, as the validator reads it', { ...owing, fields: { ...owing.fields, id: { type: 'text', required: true, readonly: true } } }],
    ['a managed object, whatever it declares', { ...owing, external: undefined }],
    ['an object that cannot be read', undefined],
  ])('%s: the row gets an id of ours, as before', async (_, item) => {
    const { p, stored } = numbering({ makesKey: vi.fn(async () => false) });
    await run({ ...p, ...declares(item) }, [{ name: 'a' }]);
    expect(stored).toEqual([{ id: expect.stringMatching(UUID), name: 'a' }]);
  });
});

describe('[#47314] rows whose key the driver makes', () => {
  const made = (count: number) => Array.from({ length: count }, (_, i) => `key-${i}`);

  it('carry the ids the driver made, asked for once a batch and only for the rows without one', async () => {
    const makeKeys = vi.fn(async ({ count }: { count: number }) => made(count));
    const { p, batches } = numbering({ makesKey: false });
    const onBeforeCreate = vi.fn();
    await run({ ...p, makeKeys }, [{ name: 'a' }, { id: 'own', name: 'b' }, { id: '', name: 'c' }], { captureUndo: true, onBeforeCreate });
    expect(makeKeys.mock.calls).toEqual([[{ object: 'order', count: 2 }]]);
    expect(batches).toEqual([[{ id: 'key-0', name: 'a' }, { id: 'own', name: 'b' }, { id: 'key-1', name: 'c' }]]);
    expect(onBeforeCreate.mock.calls).toEqual([[['key-0', 'key-1'], true]]);
  });

  it.each<[string, ImportProtocolLike['makeKeys']]>([
    ['omits the member', undefined],
    ['names no form', async () => undefined],
    ['cannot answer', async () => { throw new Error('catalog unreachable'); }],
  ])('carry a UUID where the protocol %s', async (_label, makeKeys) => {
    const { p, batches } = numbering({ makesKey: false });
    await run({ ...p, makeKeys }, [{ name: 'a' }]);
    expect(batches[0]![0]!.id).toMatch(UUID);
  });

  it('a stored row is known by its id when the database fills the key up with blanks', async () => {
    const { p, stored, batches } = numbering({ makesKey: false, fail: () => (stored.length === 0 ? { stored: true, error: lost() } : undefined) });
    p.findData = vi.fn(async () => stored.map((row) => ({ ...row, id: `${String(row.id)}    ` })));
    const summary = await run({ ...p, makeKeys: async ({ count }) => made(count) }, [{ name: 'a' }]);
    expect(batches).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(summary).toMatchObject({ created: 1, errors: 0 });
  });
});
