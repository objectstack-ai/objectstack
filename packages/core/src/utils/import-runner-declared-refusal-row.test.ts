// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44369] A refusal the platform declared reaches the import row in its own
 * words; driver text stays hidden. Which of the two a text is follows from
 * what the error declared (a 4xx status and a registered code), never from its
 * first word. The unit refusals themselves, over the real engine and the REST
 * doors, are `packages/runtime/src/import-row-unit-refusal-44369.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { mapDataError } from '@objectstack/types';
import { runImport, sanitizeRowError, type ImportProtocolLike } from './import-runner';
import type { ExportFieldMeta } from './import-field-meta.js';

const OBJECT = 'erp_item';
const GENERIC = 'The database rejected this row (a value may be invalid or already in use).';
const REFUSED = "Insert on 'erp_item' was REFUSED: 'unit' holds 'pcs', which is not a unit code.";

const thrown = (message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), extra);

async function rowFor(err: unknown, path: 'create' | 'bulk' | 'update' | 'dry run' = 'create') {
  const fail = vi.fn(async () => { throw err; });
  const p = {
    findData: vi.fn(async () => (path === 'update' ? [{ id: 'e1', name: 'r1' }] : [])),
    createData: fail,
    updateData: fail,
    ...(path === 'bulk' ? { createManyData: fail, insertManyData: vi.fn(async () => ({ outcomes: [{ ok: false, error: err }] })) } : {}),
    ...(path === 'dry run' ? { validateData: fail } : {}),
  } as unknown as ImportProtocolLike;
  const summary = await runImport({
    p, objectName: OBJECT, rows: [{ name: 'r1' }],
    metaMap: new Map<string, ExportFieldMeta>([['name', { name: 'name', type: 'text' }]]),
    writeMode: path === 'update' ? 'upsert' : 'insert', matchFields: path === 'update' ? ['name'] : [],
    dryRun: path === 'dry run', runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false,
  });
  expect(summary.errors).toBe(1);
  return summary.results[0];
}

describe('[#44369] a declared refusal is the row\'s sentence', () => {
  it.each(['create', 'bulk', 'update', 'dry run'] as const)('%s: sentence, code and field', async (path) => {
    const err = thrown(REFUSED, { code: 'ERR_UNIT_CODE_UNKNOWN', status: 400, field: 'unit' });
    expect(await rowFor(err, path)).toEqual({
      row: 1, ok: false, action: 'failed', error: REFUSED, code: 'ERR_UNIT_CODE_UNKNOWN', field: 'unit',
    });
  });

  it.each([
    ['opens with "Update"', 'Update the cost centre before saving this item.'],
    ['opens with "With"', 'With no supplier an item cannot be ordered.'],
    ['is longer than 300 characters', `${'This item cannot be saved. '.repeat(14)}Ask the owner.`],
  ])('a hook refusal that %s is shown as written, as the create door shows it', async (_label, sentence) => {
    const err = thrown(sentence, { code: 'RECORD_LOCKED', statusCode: 409 });
    const row = await rowFor(err);
    expect(row).toMatchObject({ error: sentence, code: 'RECORD_LOCKED' });
    expect(row.error).toBe(mapDataError(err, OBJECT).body.error);
  });

  it('an author\'s validation message that opens with "Update" is shown, under its finding', async () => {
    const message = 'Update the status first.';
    const err = thrown(message, { name: 'ValidationError', code: 'VALIDATION_FAILED', fields: [{ field: 'status', code: 'rule', message }] });
    expect(await rowFor(err)).toMatchObject({ error: message, code: 'rule', field: 'status' });
  });
});

describe('[#44369] text nothing vouches for is cleaned as before', () => {
  const STATEMENT = "insert into `erp_item` (`unit`) values ('secret')";
  it.each([
    ['a driver error with a dialect code', { code: 'SQLITE_ERROR' }],
    ['a dialect code beside a status', { code: '42P01', status: 400 }],
    ['a numeric driver code beside a status', { code: 1064, status: 400 }],
    ['a declared server fault', { code: 'DATABASE_ERROR', status: 500 }],
    ['nothing declared', {}],
  ])('%s', async (_label, extra) => {
    const row = await rowFor(thrown(STATEMENT, extra));
    expect(row.error).toBe(GENERIC);
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  // A remote client puts the HTTP status it was answered on its error, with the
  // remote service's own text and no `code`: a status alone declares nothing.
  it.each([
    ['driver-odata', { name: 'ODataRequestError', odataCode: '22000' }, "OData service refused POST on 'Items' (HTTP 400): "],
    ['the libSQL client', { name: 'HttpServerError' }, 'Server returned HTTP status 400: '],
  ])('a remote 4xx with no code: %s', async (_label, shape, head) => {
    const remote = { ...shape, status: 400 };
    // Anti-vacuity: the create door relays the status, so only the missing code keeps the row out.
    expect(mapDataError(thrown('x', remote), OBJECT).status).toBe(400);

    expect((await rowFor(thrown(STATEMENT, remote))).error).toBe(GENERIC);
    const long = `${head}${'remote detail '.repeat(30)}secret`;
    const row = await rowFor(thrown(long, remote));
    expect(row).toMatchObject({ error: sanitizeRowError(long), code: 'IMPORT_ROW_FAILED' });
    expect(row.error).not.toContain('secret');
  });
});
