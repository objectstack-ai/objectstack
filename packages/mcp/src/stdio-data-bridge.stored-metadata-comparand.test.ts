// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stdio data bridge does not evaluate a stored metadata table's body or
 * content-hash columns (`storedMetadataBodyRefusal`,
 * `storedMetadataHashRefusal`). A column is evaluated when a filter READS it:
 * as a condition key, or as a cross-field comparand (`{ $field }`), at any
 * depth. The bridge collects both with `filterFieldReads`, the protocol data
 * door's collector under this package's roof (the protocol is not a run-time
 * dependency of this package).
 *
 * Two halves:
 *  - parity: `filterFieldReads` answers what the protocol's collector
 *    (`collectStoredMetadataFilterFields`) answers for a filter, shape by shape, a self-referential filter and one nested past any
 *    backstop included;
 *  - the door on a real `ObjectQL` over a real `SqlDriver`: the table asked by
 *    itself and reached through a reference field, by a caller and by a system
 *    context, each refused before the engine is asked, with a scalar comparand
 *    as the control that the engine does answer such a condition.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { collectStoredMetadataFilterFields } from '@objectstack/metadata-protocol';
import { createStdioDataBridge, filterFieldReads } from './stdio-data-bridge.js';

const nested = (depth: number, leaf: Record<string, unknown>): Record<string, unknown> =>
  (depth === 0 ? leaf : { $and: [{ $not: nested(depth - 1, leaf) }] });

const cyclic: Record<string, unknown> = { title: 'a' };
cyclic.$or = [cyclic, { name: { $eq: { $field: 'metadata' } } }];

const SHAPES: Array<[string, unknown]> = [
  ['a plain key', { name: 'a' }],
  ['a dotted key', { 'metadata.config.url': 'a' }],
  ['an operator bag', { name: { $in: ['a', 'b'] } }],
  ['a comparand under an operator', { name: { $eq: { $field: 'metadata' } } }],
  ['a dotted comparand', { name: { $ne: { $field: 'metadata.label' } } }],
  ['a comparand in a list', { name: { $in: ['a', { $field: 'checksum' }] } }],
  ['a comparand under a nested operator', { name: { $not: { $eq: { $field: 'previous_checksum' } } } }],
  ['a comparand beside a relation condition', { item: { title: 'a', owner: { $field: 'metadata' } } }],
  ['combinators', { $or: [{ name: 'a' }, { $and: [{ type: 'view' }, { $not: { state: { $ne: { $field: 'checksum' } } } }] }] }],
  ['a comparand inside $and', { $and: [{ type: 'view' }, { name: { $eq: { $field: 'metadata' } } }] }],
  ['a comparand inside $or', { $or: [{ type: 'view' }, { name: { $ne: { $field: 'checksum' } } }] }],
  ['a comparand inside $not', { $not: { name: { $eq: { $field: 'previous_checksum' } } } }],
  ['a comparand in a nested relation condition', { item: { name: { $eq: { $field: 'metadata' } } } }],
  ['a comparand in a relation condition two levels down, under combinators', { $or: [{ note: { $and: [{ item: { name: { $ne: { $field: 'checksum' } } } }] } }] }],
  ['an unknown $ key over a condition', { $nor: [{ metadata: 'a' }] }],
  ['a list of conditions', [{ name: 'a' }, { type: { $eq: { $field: 'metadata' } } }]],
  ['a $field that is not a string', { name: { $eq: { $field: 7 } } }],
  ['a relation condition', { item: { metadata: 'a' } }],
  ['no filter', undefined],
  ['a scalar', 'metadata'],
  ['nested 200 combinators deep', nested(200, { name: { $eq: { $field: 'metadata' } } })],
  ['a self-referential filter', cyclic],
];

describe('filterFieldReads — every column a filter reads, as the protocol data door collects them', () => {
  for (const [label, shape] of SHAPES) {
    it(`${label}: the same columns as the protocol's collector`, () => {
      const protocol = collectStoredMetadataFilterFields('sys_metadata', { where: shape });
      expect(filterFieldReads(shape).sort()).toEqual([...protocol].sort());
    });
  }

  it('reads a comparand at a depth no backstop reaches, and ends on a self-referential filter', () => {
    expect(filterFieldReads(nested(5000, { name: { $eq: { $field: 'metadata' } } })).sort()).toEqual(['metadata', 'name']);
    expect(filterFieldReads(cyclic).sort()).toEqual(['metadata', 'name', 'title']);
  });
});

const NOTE = 'mcp_smc_note';
const SYS = { isSystem: true, userId: 'usr_system' };
const quiet: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

describe('the stdio bridge on a real engine — a cross-field comparand is a read of the column it names', () => {
  let engine: ObjectQL;

  beforeAll(async () => {
    engine = new ObjectQL({ logger: quiet } as any);
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
      true,
    );
    await engine.init();
    engine.registry.registerObject(SysMetadataObject as any, 'test-package');
    engine.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } } as any,
      'test-package',
    );
    // Registered with the engine directly: the authoring rules refuse a lookup
    // into a stored table (#24677), and the door does not rely on that.
    engine.registerApp({
      id: 'com.objectstack.qa.mcp-stored-metadata-comparand',
      name: 'Stored metadata comparand',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [{
        name: NOTE,
        label: 'Note',
        sharingModel: 'public_read_write',
        fields: { title: { name: 'title', type: 'text' }, item: { name: 'item', type: 'lookup', reference: 'sys_metadata' } },
      }],
    } as never);
    await engine.syncSchemas();
    await (engine as any).getDriverForObject('sys_organization').create('sys_organization', { id: 'org_default', name: 'Default' });
    vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
    // `m_same` holds one text in its name, its type, its body and its hash, so
    // a comparison of two columns that the engine runs tells it from `m_diff`.
    await engine.insert('sys_metadata', [
      { id: 'm_same', type: 'same', name: 'same', state: 'active', scope: 'platform', package_id: null, checksum: 'same', metadata: 'same' },
      { id: 'm_diff', type: 'view', name: 'diff', state: 'active', scope: 'platform', package_id: null, checksum: 'sha256:x', metadata: '{"name":"diff"}' },
    ], { context: SYS } as never);
    await engine.insert(NOTE, [
      { id: 'n_same', title: 'same', item: 'm_same' },
      { id: 'n_diff', title: 'diff', item: 'm_diff' },
    ], { context: SYS } as never);
  }, 60_000);

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  function bridgeFor(isSystem: boolean) {
    const find = vi.spyOn(engine, 'find');
    const aggregate = vi.spyOn(engine, 'aggregate');
    const bridge = createStdioDataBridge({
      engine: engine as unknown as IDataEngine,
      metadataService: { getObject: async (name: string) => engine.getSchema(name) } as unknown as IMetadataService,
      resolvePrincipal: async () => ({ userId: 'u1', isSystem }) as unknown as ExecutionContext,
    });
    return { bridge, asked: () => find.mock.calls.length + aggregate.mock.calls.length, restore: () => { find.mockRestore(); aggregate.mockRestore(); } };
  }

  // [label, object asked, where, the stored column]
  const READS: Array<[string, string, Record<string, unknown>, string]> = [
    ['the body as a comparand, on the table itself', 'sys_metadata', { name: { $eq: { $field: 'metadata' } } }, 'metadata'],
    ['the body as a comparand under $ne and $or, on the table itself', 'sys_metadata', { $or: [{ type: 'x' }, { name: { $ne: { $field: 'metadata' } } }] }, 'metadata'],
    ['a path into the body as a comparand, on the table itself', 'sys_metadata', { name: { $eq: { $field: 'metadata.name' } } }, 'metadata'],
    ['the content hash as a comparand, on the table itself', 'sys_metadata', { name: { $eq: { $field: 'checksum' } } }, 'checksum'],
    ['the body as a comparand, through a reference field', NOTE, { item: { name: { $eq: { $field: 'metadata' } } } }, 'metadata'],
    ['the content hash as a comparand, through a reference field', NOTE, { item: { name: { $eq: { $field: 'checksum' } } } }, 'checksum'],
  ];

  for (const isSystem of [false, true]) {
    const who = isSystem ? 'a system context' : 'a caller';

    it(`CONTROL ${who}: a scalar column as a comparand is answered, on the table and through a reference field`, async () => {
      const { bridge, restore } = bridgeFor(isSystem);
      try {
        const direct = await bridge.query('sys_metadata', { where: { name: { $eq: { $field: 'type' } } } });
        expect((direct as any).records.map((r: { id: string }) => r.id)).toEqual(['m_same']);
        const reached = await bridge.query(NOTE, { where: { item: { name: { $eq: { $field: 'type' } } } } });
        expect((reached as any).records.map((r: { id: string }) => r.id)).toEqual(['n_same']);
      } finally {
        restore();
      }
    });

    for (const [label, object, where, column] of READS) {
      it(`${who}: ${label} answers INVALID_FIELD / 400 and the engine is not asked`, async () => {
        const { bridge, asked, restore } = bridgeFor(isSystem);
        try {
          for (const run of [
            () => bridge.query(object, { where }),
            () => bridge.aggregate!(object, { where, aggregations: [{ function: 'count', alias: 'n' }] }),
          ]) {
            const err = (await run().then(() => null, (e: unknown) => e)) as
              | (Error & { code?: string; status?: number; object?: string; field?: string })
              | null;
            expect(err, 'the call resolved: no refusal was raised').toBeTruthy();
            expect(err).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'sys_metadata', field: column });
          }
          expect(asked()).toBe(0);
        } finally {
          restore();
        }
      });
    }
  }
});
