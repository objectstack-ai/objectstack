// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44373] A `tree` field is a reference to the seed loader, as a `lookup` is.
 *
 * The loader listed the reference types by hand, twice, and `tree` was in
 * neither list: the field contributed no row to the dependency graph, so its
 * natural key was stored verbatim and nothing reported it; and two datasets
 * that name one parent by its name and by its id were refused as a clash. What
 * the database ends up holding is pinned on a real driver in
 * `packages/runtime/src/seed-tree-reference-real-driver-44373.integration.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { REFERENCE_VALUE_TYPES, SeedLoaderRequestSchema } from '@objectstack/spec/data';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { SeedLoaderService } from './seed-loader.js';

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() });
const metadata = { getObject: vi.fn(async () => undefined) } as unknown as IMetadataService;

const groupWith = (parent: Record<string, unknown>) => ({
  name: 'erp_item_group',
  tenancy: { enabled: false },
  fields: { id: { type: 'text' }, name: { type: 'text' }, parent_group: parent },
});

function loaderOver(definition: Record<string, unknown>, rows: Array<Record<string, unknown>> = []) {
  const engine = {
    getSchema: vi.fn((name: string) => (name === definition.name ? definition : undefined)),
    find: vi.fn(async (_object: string, query?: { where?: Record<string, unknown> }) =>
      rows.filter((row) => Object.entries(query?.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        return row[k] === v;
      }))),
  } as unknown as IDataEngine;
  return new SeedLoaderService(engine, metadata, logger());
}

describe('[#44373] seed dependency graph: a `tree` field', () => {
  it.each([...REFERENCE_VALUE_TYPES])('a `%s` field is a reference row of its own type', async (type) => {
    const reference = type === 'user' ? 'sys_user' : 'erp_item_group';
    const graph = await loaderOver(groupWith({ type, reference })).buildDependencyGraph(['erp_item_group']);
    const row = graph.nodes[0].references.find((r) => r.field === 'parent_group');
    expect(row).toMatchObject({ targetObject: reference, targetField: 'name', fieldType: type });
    expect(row?.multiple).toBeUndefined();
  });

  it('points at its own object, so it adds no cycle and changes no load order', async () => {
    const graph = await loaderOver(groupWith({ type: 'tree', reference: 'erp_item_group' })).buildDependencyGraph(['erp_item_group']);
    expect(graph.insertOrder).toEqual(['erp_item_group']);
    expect(graph.circularDependencies).toEqual([]);
  });

  it('CONTROL: a text column carrying a stray `reference` is still no reference', async () => {
    const graph = await loaderOver(groupWith({ type: 'text', reference: 'erp_item_group' })).buildDependencyGraph(['erp_item_group']);
    expect(graph.nodes[0].references.filter((r) => r.field === 'parent_group')).toEqual([]);
  });
});

describe('[#44373] two datasets that name one parent two ways', () => {
  /** One parent by its name and by its id, as an `upsert` and a later `update`. */
  const clashErrors = async (type: string) => {
    const definition = groupWith({ type, ...(type === 'text' ? {} : { reference: 'erp_item_group' }) });
    const loader = loaderOver(definition, [{ id: 'g_materials', name: 'Materials' }]);
    const result = await loader.load(SeedLoaderRequestSchema.parse({
      seeds: [
        { object: 'erp_item_group', externalId: 'name', mode: 'upsert', records: [{ name: 'Boards', parent_group: 'Materials' }] },
        { object: 'erp_item_group', externalId: 'name', mode: 'update', records: [{ name: 'Boards', parent_group: 'g_materials' }] },
      ],
      // A dry run judges the clash and writes nothing.
      config: { dryRun: true },
    }) as never);
    return result.errors.filter((e) => e.recordIndex === 0 && /two datasets|another dataset|dataset/i.test(e.message));
  };

  it('are not refused as a clash on a `tree` column, as on a `lookup`', async () => {
    expect(await clashErrors('tree')).toEqual([]);
    expect(await clashErrors('lookup')).toEqual([]);
  });

  it('CONTROL: the same two values on a text column are refused', async () => {
    expect(await clashErrors('text')).toHaveLength(1);
  });
});
