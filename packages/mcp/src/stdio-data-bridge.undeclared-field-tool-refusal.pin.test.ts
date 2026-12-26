// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [engine-undeclared-field-refusal] Transport parity for the no-readable-field-
 * schema refusal: the stdio MCP transport refuses an object it HOLDS without a
 * resolvable field set exactly as the HTTP bridge does
 * (`mcp-undeclared-field-tool-refusal.pin.test.ts` in `@objectstack/runtime`),
 * at the bridge's own entry, AFTER the disabled-package and exposure verdicts.
 *
 * The three outcomes, by what the object reads as, for `query_records`,
 * `get_record` and `aggregate_records` alike:
 *  - held WITHOUT a resolvable field set → refused `INVALID_FIELD` / 400, the
 *    query never reaches the engine;
 *  - the registry does not hold the name → the gate passes and the engine
 *    settles existence (here the double answers, so the read is simply reached);
 *  - held WITH a field set → served.
 *
 * A system caller is exempt throughout. The refusal is server code at the
 * bridge's entry; it is never carried on the request.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate } from '@objectstack/objectql';
import { createStdioDataBridge } from './stdio-data-bridge.js';

const WITH_SCHEMA = 'crm_note';
const HELD_NO_SCHEMA = 'legacy_external_ledger'; // held, no field set
const UNKNOWN = 'mistyped_object'; // the metadata reads do not hold it

const PRINCIPAL = { userId: 'u1', isSystem: false } as unknown as ExecutionContext;
const SYSTEM = { userId: 'u1', isSystem: true } as unknown as ExecutionContext;

/** The object definition each name resolves to, by name (nothing for UNKNOWN). */
function defOf(name: string): unknown {
  if (name === WITH_SCHEMA) return { name: WITH_SCHEMA, label: 'Note', fields: { title: { name: 'title', label: 'Title', type: 'text' } } };
  if (name === HELD_NO_SCHEMA) return { name: HELD_NO_SCHEMA, label: 'Ledger', datasource: 'ext_ds' };
  return undefined;
}

function makeBridge(
  context: ExecutionContext = PRINCIPAL,
  opts: {
    /** The engine REGISTRY read (`engineObjectDefinition`), the source the engine judges by. */
    registryGetObject?: (name: string) => unknown;
    /** The merged / copy read (`readObjectDeclaration`, via `metadataService.getObject`). */
    metadataGetObject?: (name: string) => unknown;
  } = {},
) {
  const find = vi.fn(async () => [] as Array<Record<string, unknown>>);
  const aggregate = vi.fn(async () => [{ n: 0 }]);
  const engine = {
    find,
    findOne: vi.fn(async (object: string, query?: any) => { assertEngineFindOnePredicate(object, query); return null; }),
    insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    count: vi.fn(async () => 0),
    aggregate,
    // The registry the engine judges by. Absent here, `engineObjectDefinition`
    // answers nothing and the gate falls back to the merged read (the default).
    ...(opts.registryGetObject ? { registry: { getObject: opts.registryGetObject } } : {}),
  };
  const metadataService = {
    listObjects: vi.fn(async () => []),
    getObject: vi.fn(async (name: string) => (opts.metadataGetObject ? opts.metadataGetObject(name) : defOf(name))),
    get: vi.fn(async () => null), list: vi.fn(async () => []), exists: vi.fn(async () => true),
    getRegisteredTypes: vi.fn(async () => ['object']), register: vi.fn(), unregister: vi.fn(),
  };
  const bridge = createStdioDataBridge({
    engine: engine as unknown as IDataEngine,
    metadataService: metadataService as unknown as IMetadataService,
    resolvePrincipal: async () => context,
  });
  return { bridge, find, aggregate };
}

const refusesSchemaLess = async (p: Promise<unknown>) => {
  const err: any = await p.then(() => null, (e) => e);
  expect(err, 'the call resolved — no schema-less refusal was raised').toBeTruthy();
  expect(err.code).toBe('INVALID_FIELD');
  expect(err.status).toBe(400);
  expect(err.object).toBe(HELD_NO_SCHEMA);
  expect(String(err.message)).toContain('exposes no declared field schema');
};

describe('stdio MCP tool door refuses an object held without a readable field schema', () => {
  it('query is refused, before the engine read', async () => {
    const { bridge, find } = makeBridge();
    await refusesSchemaLess(bridge.query(HELD_NO_SCHEMA, { limit: 5 }));
    expect(find).not.toHaveBeenCalled();
  });
  it('get is refused', async () => {
    const { bridge } = makeBridge();
    await refusesSchemaLess(bridge.get(HELD_NO_SCHEMA, 'x'));
  });
  it('aggregate is refused', async () => {
    const { bridge, aggregate } = makeBridge();
    await refusesSchemaLess(bridge.aggregate!(HELD_NO_SCHEMA, { aggregations: [{ function: 'count', field: 'id', alias: 'n' }] }));
    expect(aggregate).not.toHaveBeenCalled();
  });
});

describe('stdio MCP tool door passes a name the registry does not hold', () => {
  it('query reaches the engine (the gate did not refuse)', async () => {
    const { bridge, find } = makeBridge();
    await expect(bridge.query(UNKNOWN, { limit: 5 })).resolves.toBeDefined();
    expect(find).toHaveBeenCalled();
  });
  it('aggregate reaches the engine', async () => {
    const { bridge, aggregate } = makeBridge();
    await bridge.aggregate!(UNKNOWN, { aggregations: [{ function: 'count', field: 'id', alias: 'n' }] });
    expect(aggregate).toHaveBeenCalled();
  });
});

describe('stdio MCP tool door serves an object held with a field set', () => {
  it('query, aggregate reach the engine for a schema object', async () => {
    const { bridge, find, aggregate } = makeBridge();
    await expect(bridge.query(WITH_SCHEMA, { limit: 5 })).resolves.toBeDefined();
    await bridge.aggregate!(WITH_SCHEMA, { aggregations: [{ function: 'count', field: 'id', alias: 'n' }] });
    expect(find).toHaveBeenCalled();
    expect(aggregate).toHaveBeenCalled();
  });
});

describe('a system caller is exempt', () => {
  it('query on a held schema-less object is served for a system caller', async () => {
    const { bridge, find } = makeBridge(SYSTEM);
    await expect(bridge.query(HELD_NO_SCHEMA, { limit: 5 })).resolves.toBeDefined();
    expect(find).toHaveBeenCalled();
  });
});

describe('the gate judges by the registry the engine judges by, not the merged copy', () => {
  // The registry holds this object WITHOUT a field set — so the engine judges
  // its names against nothing. The gate must refuse it whatever the merged copy
  // says, because the merged copy is not what the engine judges by.
  const REGISTRY_NO_FIELDS = 'registry_held_no_fields';
  const registryNoFields = (name: string): unknown =>
    name === REGISTRY_NO_FIELDS ? { name: REGISTRY_NO_FIELDS, label: 'Ledger', datasource: 'ext_ds' } : undefined;
  const withFields = (name: string): unknown =>
    name === REGISTRY_NO_FIELDS
      ? { name: REGISTRY_NO_FIELDS, label: 'Ledger', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }
      : undefined;

  const refusesRegistryObject = async (p: Promise<unknown>) => {
    const err: any = await p.then(() => null, (e) => e);
    expect(err, 'the call resolved — no refusal was raised').toBeTruthy();
    expect(err.code).toBe('INVALID_FIELD');
    expect(err.status).toBe(400);
    expect(err.object).toBe(REGISTRY_NO_FIELDS);
  };

  it('registry holds it without a field set and the merged read answers nothing → refused', async () => {
    const { bridge, find } = makeBridge(PRINCIPAL, { registryGetObject: registryNoFields, metadataGetObject: () => undefined });
    await refusesRegistryObject(bridge.query(REGISTRY_NO_FIELDS, { limit: 5 }));
    expect(find).not.toHaveBeenCalled();
  });

  it('registry holds it without a field set and the merged read gives fields → still refused', async () => {
    const { bridge, find } = makeBridge(PRINCIPAL, { registryGetObject: registryNoFields, metadataGetObject: withFields });
    await refusesRegistryObject(bridge.query(REGISTRY_NO_FIELDS, { limit: 5 }));
    expect(find).not.toHaveBeenCalled();
  });
});
