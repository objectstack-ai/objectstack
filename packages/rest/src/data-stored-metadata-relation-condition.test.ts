// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stored metadata table's body and content-hash columns are never evaluated
 * for a caller: the generic data door refuses a filter or a sort by them
 * (`storedMetadataBodyPredicateRefusal`, `storedMetadataHashEvaluateRefusal`).
 * The rule holds for a read of ANOTHER object that reaches the table through a
 * reference field too: a condition beneath the lookup, at any hop, under a
 * combinator, as a cross-field comparand, or inside an `expand` entry's filter,
 * is refused in the same envelope, naming the stored table and the place.
 *
 * Measured through `POST /api/v1/data/:object/query` on a real `ObjectQL` over
 * a real `SqlDriver`, with the stored tables' own definitions. The objects that
 * hold the lookups are registered with the engine directly: the authoring rules
 * refuse such a lookup (#24677), and the door does not rely on that.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const NOTE = 'rest_smrc_note';
const FOLDER = 'rest_smrc_folder';
const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const MEMBER_CTX = { userId: 'usr_member', positions: [], permissions: [], posture: 'MEMBER' };

/** A text the stored view holds, and one no row holds. */
const HELD = 'SMRC-HELD-LABEL';
const ABSENT = 'SMRC-ABSENT';

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

const idsOf = (body: any): string[] => (Array.isArray(body) ? body : body?.records ?? []).map((r: any) => r.id).sort();

/** The door's refusal of `column` on `table`, with the place it names in its message. */
const expectRefusal = (res: { status: number; body: any }, column: string, table: string, place: string) => {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  expect(res.body).toMatchObject({ code: 'INVALID_FIELD', field: column, object: table });
  expect(String(res.body.error)).toContain(`'${table}' by '${column}' (${place})`);
};

describe('a stored metadata table reached through a reference field is asked the rule of its own door', () => {
  let engine: ObjectQL;
  let query: (object: string, body: Record<string, unknown>) => Promise<{ status: number; body: any }>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
      true,
    );
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject]) engine.registry.registerObject(o as any, 'test-package');
    engine.registerApp({
      id: 'com.objectstack.qa.stored-metadata-relation-condition',
      name: 'Stored metadata relation condition',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [
        {
          name: NOTE,
          label: 'Note',
          sharingModel: 'public_read_write',
          fields: {
            title: { name: 'title', type: 'text' },
            item: { name: 'item', type: 'lookup', reference: 'sys_metadata' },
            version: { name: 'version', type: 'lookup', reference: 'sys_metadata_history' },
          },
        },
        {
          name: FOLDER,
          label: 'Folder',
          sharingModel: 'public_read_write',
          fields: { note: { name: 'note', type: 'lookup', reference: NOTE } },
        },
      ],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

    const body = JSON.stringify({ name: 'smrc_view', label: HELD });
    await engine.insert('sys_metadata', {
      id: 'row_view', type: 'view', name: 'smrc_view', state: 'active', scope: 'platform', package_id: null,
      checksum: 'sha256:smrc-now', metadata: body,
    }, { context: SYS_CTX } as never);
    await engine.insert('sys_metadata_history', {
      id: 'hist_view', event_seq: 1, type: 'view', name: 'smrc_view', version: 1, operation_type: 'create',
      checksum: 'sha256:smrc-now', previous_checksum: 'sha256:smrc-before', change_note: 'from sha256:smrc-before',
      recorded_at: new Date().toISOString(), metadata: body,
    }, { context: SYS_CTX } as never);
    await engine.insert(NOTE, [
      { id: 'n1', title: 'about the view', item: 'row_view', version: 'hist_view' },
      { id: 'n2', title: 'about nothing' },
    ], { context: SYS_CTX } as never);
    await engine.insert(FOLDER, [{ id: 'f1', note: 'n1' }, { id: 'f2', note: 'n2' }], { context: SYS_CTX } as never);

    const protocol = new ObjectStackProtocolImplementation(engine as any);
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => MEMBER_CTX;
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/query');
    expect(route).toBeDefined();
    query = async (object, body) => {
      const res = makeRes();
      await route!.handler({ params: { object }, body: JSON.parse(JSON.stringify(body)), query: {}, headers: {} } as any, res);
      return { status: res._status ?? 200, body: res._json };
    };
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  /** The door's answer to `object`'s query: the same for a held text and an absent one, bar the text itself. */
  const answered = async (object: string, build: (text: string) => Record<string, unknown>) => {
    const [held, absent] = [await query(object, build(HELD)), await query(object, build(ABSENT))];
    expect(absent).toEqual(held);
    return held;
  };

  it('CONTROL the stored tables are readable to this caller, and the door refuses a filter of the table itself', async () => {
    expect(idsOf((await query('sys_metadata', { fields: ['id'] })).body)).toEqual(['row_view']);
    expect(idsOf((await query('sys_metadata_history', { fields: ['id'] })).body)).toEqual(['hist_view']);
    expectRefusal(await query('sys_metadata', { where: { metadata: { $contains: HELD } } }), 'metadata', 'sys_metadata', 'filter');
  });

  it('CONTROL a condition through the lookup by a scalar column of the stored table is answered, at one hop and at two', async () => {
    expect(idsOf((await query(NOTE, { where: { item: { type: 'view' } }, fields: ['id'] })).body)).toEqual(['n1']);
    expect(idsOf((await query(NOTE, { where: { item: { type: 'page' } }, fields: ['id'] })).body)).toEqual([]);
    expect(idsOf((await query(NOTE, { where: { version: { operation_type: 'create' } }, fields: ['id'] })).body)).toEqual(['n1']);
    expect(idsOf((await query(FOLDER, { where: { note: { item: { name: 'smrc_view' } } }, fields: ['id'] })).body)).toEqual(['f1']);
  });

  const BODY_SHAPES: Array<[string, string, string, string, (text: string) => Record<string, unknown>]> = [
    ['beneath the lookup', NOTE, 'sys_metadata', 'filter.item', (t) => ({ where: { item: { metadata: { $contains: t } } } })],
    ['beneath the lookup into the history table', NOTE, 'sys_metadata_history', 'filter.version', (t) => ({ where: { version: { metadata: { $contains: t } } } })],
    ['two hops away', FOLDER, 'sys_metadata', 'filter.note.item', (t) => ({ where: { note: { item: { metadata: { $contains: t } } } } })],
    ['under $or and $not', NOTE, 'sys_metadata', 'filter.item', (t) => ({ where: { $or: [{ title: 'x' }, { $not: { item: { metadata: { $contains: t } } } }] } })],
    ['in the array form of a filter', NOTE, 'sys_metadata', 'filter.item', (t) => ({ where: { $and: [{ item: { metadata: { $contains: t } } }] } })],
    ['beside a scalar column of the stored table', NOTE, 'sys_metadata', 'filter.item', (t) => ({ where: { item: { type: 'view', metadata: { $contains: t } } } })],
    ['under a combinator beside a scalar column of the stored table', NOTE, 'sys_metadata', 'filter.item', (t) => ({ where: { item: { type: 'view', $or: [{ metadata: { $contains: t } }] } } })],
    ['inside an expand entry\'s filter', FOLDER, 'sys_metadata', "expand['note'].filter.item", (t) => ({ expand: { note: { object: NOTE, where: { item: { metadata: { $contains: t } } } } } })],
    ['as an expand entry\'s own filter', NOTE, 'sys_metadata', "expand['item'].filter", (t) => ({ expand: { item: { object: 'sys_metadata', where: { metadata: { $contains: t } } } } })],
    ['in an aggregation\'s own filter', NOTE, 'sys_metadata', 'aggregations[0].filter.item', (t) => ({ aggregations: [{ function: 'count', alias: 'n', filter: { item: { metadata: { $contains: t } } } }] })],
  ];
  for (const [label, object, table, param, build] of BODY_SHAPES) {
    it(`a condition on the body column ${label} is refused, whatever text it asks for`, async () => {
      expectRefusal(await answered(object, build), 'metadata', table, param);
    });
  }

  it('a cross-field comparand that reads the body column beneath the lookup is refused', async () => {
    expectRefusal(await query(NOTE, { where: { item: { name: { $ne: { $field: 'metadata' } } } } }), 'metadata', 'sys_metadata', 'filter.item');
  });

  it('a sort by the body column in an expand entry is refused', async () => {
    expectRefusal(
      await query(NOTE, { expand: { item: { object: 'sys_metadata', orderBy: [{ field: 'metadata', order: 'asc' }] } } }),
      'metadata', 'sys_metadata', "expand['item'].sort",
    );
  });

  const HASH_SHAPES: Array<[string, string, string, Record<string, unknown>]> = [
    ['checksum', 'sys_metadata', 'filter.item', { where: { item: { checksum: 'sha256:smrc-now' } } }],
    ['checksum', 'sys_metadata_history', 'filter.version', { where: { version: { checksum: 'sha256:smrc-now' } } }],
    ['previous_checksum', 'sys_metadata_history', 'filter.version', { where: { version: { previous_checksum: 'sha256:smrc-before' } } }],
    ['change_note', 'sys_metadata_history', 'filter.version', { where: { version: { change_note: { $contains: 'sha256:smrc-before' } } } }],
  ];
  for (const [column, table, param, body] of HASH_SHAPES) {
    it(`a condition on '${column}' of '${table}' beneath the lookup is refused as the table's own door refuses it`, async () => {
      const own = (body.where as Record<string, Record<string, unknown>>)[param.split('.')[1]];
      expectRefusal(await query(table, { where: own }), column, table, 'filter');
      expectRefusal(await query(NOTE, body), column, table, param);
    });
  }

  it('CONTROL an aggregation\'s own filter by a scalar column through the lookup keeps the engine\'s answer for that form', async () => {
    const res = await query(NOTE, { aggregations: [{ function: 'count', alias: 'n', filter: { item: { type: 'view' } } }] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_FILTER');
  });

  it('CONTROL a lookup whose value holds only a combinator is no condition on the related object: the engine refuses it for every text', async () => {
    const res = await answered(NOTE, (t) => ({ where: { item: { $or: [{ type: 'view' }, { metadata: { $contains: t } }] } } }));
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toContain('not one this driver evaluates');
  });

  it('CONTROL an object with a column of its own named like the body column is read by it', async () => {
    const res = await query(NOTE, { where: { title: { $contains: 'view' } }, fields: ['id'] });
    expect(idsOf(res.body)).toEqual(['n1']);
  });
});
