// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
// Module-top so the first load is paid during collection, not inside a clocked case.
import '@objectstack/driver-sql';
import type { IntrospectedSchema } from '@objectstack/spec/contracts';
// The prefix rule's ONE authored message source — refusal pins below compute
// their expected text from it rather than copying strings, so the assertion
// can never drift from the rule (#11061).
import { validateObjectNamespacePrefix } from '@objectstack/spec/kernel';
import {
  ExternalDatasourceService,
  type DatasourceLike,
  type ObjectLike,
} from '../external-datasource-service.js';
import { datasourceNotFoundError } from '../datasource-admin-service.js';

/** Build a fake introspected schema for the `warehouse` datasource. */
function warehouseSchema(): IntrospectedSchema {
  return {
    dialect: 'postgres',
    introspectedAt: '2026-05-30T00:00:00.000Z',
    tables: {
      'mart.fact_orders': {
        name: 'mart.fact_orders',
        indexes: [],
        columns: [
          { name: 'order_id', type: 'text', nullable: false, primaryKey: true },
          { name: 'customer_id', type: 'text', nullable: false, primaryKey: false },
          { name: 'amount', type: 'numeric(10,2)', nullable: true, primaryKey: false },
          { name: 'ordered_at', type: 'timestamptz', nullable: true, primaryKey: false },
          { name: 'metadata', type: 'jsonb', nullable: true, primaryKey: false },
          { name: 'geo', type: 'geography', nullable: true, primaryKey: false },
        ],
      },
      'public.dim_customer': {
        name: 'public.dim_customer',
        indexes: [],
        columns: [
          { name: 'id', type: 'text', nullable: false, primaryKey: true },
          { name: 'name', type: 'varchar(255)', nullable: true, primaryKey: false },
        ],
      },
    },
  };
}

function makeService(overrides?: {
  datasource?: DatasourceLike;
  objects?: ObjectLike[];
}) {
  const ds: DatasourceLike = overrides?.datasource ?? {
    name: 'warehouse',
    schemaMode: 'external',
    external: { allowedSchemas: ['mart', 'public'] },
  };
  const objects = overrides?.objects ?? [];
  return new ExternalDatasourceService({
    introspect: async () => warehouseSchema(),
    getDatasource: async (n) => (n === ds.name ? ds : undefined),
    getObject: async (n) => objects.find((o) => o.name === n),
    listObjects: async () => objects,
  });
}

describe('listRemoteTables', () => {
  it('lists tables with parsed schema + column counts', async () => {
    const svc = makeService();
    const tables = await svc.listRemoteTables('warehouse');
    expect(tables).toHaveLength(2);
    const orders = tables.find((t) => t.name === 'fact_orders')!;
    expect(orders.schema).toBe('mart');
    expect(orders.columnCount).toBe(6);
  });

  it('filters by requested schema', async () => {
    const svc = makeService();
    const tables = await svc.listRemoteTables('warehouse', { schema: 'public' });
    expect(tables.map((t) => t.name)).toEqual(['dim_customer']);
  });

  it('respects allowedSchemas', async () => {
    const svc = makeService({
      datasource: { name: 'warehouse', schemaMode: 'external', external: { allowedSchemas: ['mart'] } },
    });
    const tables = await svc.listRemoteTables('warehouse');
    expect(tables.map((t) => t.name)).toEqual(['fact_orders']);
  });
});

describe('generateObjectDraft', () => {
  it('maps columns to field types and flags lossy/unknown for review', async () => {
    const svc = makeService();
    const draft = await svc.generateObjectDraft('warehouse', 'fact_orders');

    expect(draft.name).toBe('fact_orders');
    expect(draft.datasource).toBe('warehouse');
    const fields = draft.definition.fields as Record<string, { type: string; primaryKey?: boolean }>;
    /**
     * `order_id` is the table's primary key, and the field carries NOTHING
     * about that.
     *
     * This assertion used to read `{ type: 'text', primaryKey: true }`. It was
     * flipped by the maintainer ruling of 2026-08-22 (「同意所有」, item 8 = D,
     * recorded on #11000): `fields.<f>.primaryKey` is not a key of the spec
     * field schema, so the draft it pinned was one `tsc --noEmit` refused
     * (`TS2353`) and `ObjectSchema.safeParse` refused (`unrecognized_keys`).
     * The pin is kept, not deleted — inverted, it is now the guard that the
     * unauthorable key does not come back. `toEqual` (not `toMatchObject`) is
     * load-bearing here: it is what makes the assertion fail on an EXTRA key.
     *
     * Where the key went instead is pinned in
     * `external-object-draft-primary-key.test.ts`, and why its field is `id`
     * (#46593) in `external-object-draft-key-as-id-46593.test.ts`.
     */
    expect(fields.order_id).toBeUndefined();
    expect(fields.id).toEqual({ type: 'text', label: 'Order Id' });
    expect(fields.amount.type).toBe('number');
    expect(fields.ordered_at.type).toBe('datetime');
    expect(fields.metadata.type).toBe('json');
    // geography is unknown → defaulted to text + review note.
    expect(fields.geo.type).toBe('text');
    expect(draft.review.some((r) => r.column === 'geo')).toBe(true);

    // Source carries the external binding + a REVIEW marker.
    expect(draft.source).toContain("remoteName: 'fact_orders'");
    expect(draft.source).toContain("remoteSchema: 'mart'");
    expect(draft.source).toContain('REVIEW:');
    // Same flip, source side: the rendered field line no longer carries the
    // key, and the introspected key survives as the comment ruling D requires.
    expect(draft.source).toContain("id: { type: 'text', label: 'Order Id' },");
    expect(draft.source).not.toContain('primaryKey: true');
    expect(draft.source).toContain('// Remote primary key: id');
  });

  it('honours include/exclude/rename/primaryKey options', async () => {
    const svc = makeService();
    const draft = await svc.generateObjectDraft('warehouse', 'fact_orders', {
      includeColumns: ['order_id', 'amount'],
      rename: { amount: 'total' },
      primaryKey: ['order_id'],
    });
    const fields = draft.definition.fields as Record<string, unknown>;
    expect(Object.keys(fields)).toEqual(['id', 'total']);
    // `opts.primaryKey` still HAS an effect after ruling D — it moved from the
    // definition to the comment. An implementation that dropped the option
    // entirely would pass every other assertion in this file.
    expect(draft.source).toContain('// Remote primary key: id');
  });

  it('throws when the remote table is missing', async () => {
    const svc = makeService();
    await expect(svc.generateObjectDraft('warehouse', 'nope')).rejects.toThrow(/not found/);
  });
});

describe('importObject', () => {
  /** Build a service with a recording persistObject (runtime metadata store). */
  function makeImporter(persistObject?: (name: string, def: Record<string, unknown>) => Promise<void>) {
    const persisted: Array<{ name: string; def: Record<string, unknown> }> = [];
    const svc = new ExternalDatasourceService({
      introspect: async () => warehouseSchema(),
      getDatasource: async () => ({ name: 'warehouse', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      persistObject:
        persistObject ?? (async (name, def) => { persisted.push({ name, def }); }),
    });
    return { svc, persisted };
  }

  it('persists a runtime federated object and returns name/definition/review', async () => {
    const { svc, persisted } = makeImporter();
    const result = await svc.importObject('warehouse', 'fact_orders');

    expect(result.name).toBe('fact_orders');
    expect(persisted).toHaveLength(1);
    expect(persisted[0].name).toBe('fact_orders');
    const def = persisted[0].def as { datasource: string; external: { remoteName: string; writable?: boolean } };
    expect(def.datasource).toBe('warehouse');
    expect(def.external.remoteName).toBe('fact_orders');
    // Read-only by default — no writable flag leaks in.
    expect(def.external.writable).toBeUndefined();
    // The geography column surfaced a review note (carried over from the draft).
    expect(result.review.some((r) => r.column === 'geo')).toBe(true);
  });

  it('applies the name override and writable opt-in', async () => {
    const { svc, persisted } = makeImporter();
    const result = await svc.importObject('warehouse', 'fact_orders', {
      name: 'wh_orders',
      writable: true,
    });
    expect(result.name).toBe('wh_orders');
    const def = persisted[0].def as { name: string; label: string; external: { writable?: boolean } };
    expect(def.name).toBe('wh_orders');
    expect(def.label).toBe('Wh Orders');
    expect(def.external.writable).toBe(true);
  });

  it('forwards draft options (include/rename) through to the persisted fields', async () => {
    const { svc, persisted } = makeImporter();
    await svc.importObject('warehouse', 'fact_orders', {
      includeColumns: ['order_id', 'amount'],
      rename: { amount: 'total' },
    });
    const def = persisted[0].def as { fields: Record<string, unknown> };
    expect(Object.keys(def.fields)).toEqual(['id', 'total']);
  });

  it('throws when no writable metadata store is wired', async () => {
    const svc = new ExternalDatasourceService({
      introspect: async () => warehouseSchema(),
      getDatasource: async () => ({ name: 'warehouse', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      // no persistObject
    });
    await expect(svc.importObject('warehouse', 'fact_orders')).rejects.toThrow(
      /writable metadata store/,
    );
  });

  it('throws when the remote table is missing (no persistence)', async () => {
    const { svc, persisted } = makeImporter();
    await expect(svc.importObject('warehouse', 'ghost')).rejects.toThrow(/not found/);
    expect(persisted).toHaveLength(0);
  });
});

/**
 * Every generated field carries a readable label, derived by the SAME function
 * that labels the object (snake_case → Title Case). Without one the record
 * form of a synced object shows the raw column name (`part_no`) as the input's
 * label, while the object itself reads as a sentence.
 */
describe('generated field labels', () => {
  function sparePartsSchema(): IntrospectedSchema {
    return {
      dialect: 'sqlite',
      introspectedAt: '2026-11-05T00:00:00.000Z',
      tables: {
        spare_parts: {
          name: 'spare_parts',
          indexes: [],
          columns: [
            { name: 'id', type: 'integer', nullable: false, primaryKey: true },
            { name: 'part_no', type: 'text', nullable: false, primaryKey: false },
            { name: 'part_name', type: 'text', nullable: true, primaryKey: false },
            { name: 'PartNo', type: 'text', nullable: true, primaryKey: false },
          ],
        },
      },
    };
  }
  function makeSpareParts() {
    const persisted: Array<{ name: string; def: Record<string, unknown> }> = [];
    const svc = new ExternalDatasourceService({
      introspect: async () => sparePartsSchema(),
      getDatasource: async () => ({ name: 'parts_db', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      persistObject: async (name, def) => { persisted.push({ name, def }); },
    });
    return { svc, persisted };
  }

  it('labels each field of the draft from its field name, and the object label is unchanged', async () => {
    const { svc } = makeSpareParts();
    const draft = await svc.generateObjectDraft('parts_db', 'spare_parts');
    const fields = draft.definition.fields as Record<string, { type: string; label?: string }>;
    expect(fields.id).toEqual({ type: 'number', label: 'Id' });
    expect(fields.part_no).toEqual({ type: 'text', label: 'Part No' });
    expect(fields.part_name).toEqual({ type: 'text', label: 'Part Name' });
    // A column that is not snake_case is labelled from the field name it is
    // saved under (`PartNo` → `part_no`, taken → `part_no_2`), never from the
    // raw remote spelling.
    expect(fields.part_no_2).toEqual({ type: 'text', label: 'Part No 2' });
    // Control: the object label is derived exactly as before.
    expect(draft.definition.label).toBe('Spare Parts');
    // The rendered source carries the same label the definition does.
    expect(draft.source).toContain("part_no: { type: 'text', label: 'Part No' },");
  });

  it('a renamed column is labelled from the name it is renamed to', async () => {
    const { svc } = makeSpareParts();
    const draft = await svc.generateObjectDraft('parts_db', 'spare_parts', {
      includeColumns: ['part_no'],
      rename: { part_no: 'catalogue_number' },
    });
    const fields = draft.definition.fields as Record<string, { label?: string }>;
    expect(fields.catalogue_number?.label).toBe('Catalogue Number');
  });

  it('the persisted object of an import carries the same field labels', async () => {
    const { svc, persisted } = makeSpareParts();
    await svc.importObject('parts_db', 'spare_parts');
    const def = persisted[0]!.def as { label: string; fields: Record<string, { label?: string }> };
    expect(def.fields.part_no?.label).toBe('Part No');
    expect(def.fields.part_name?.label).toBe('Part Name');
    expect(def.label).toBe('Spare Parts');
  });
});

/**
 * ADR-0028 namespace prefix on the `opts.name` OVERRIDE path (#11061).
 *
 * The derived path resolves the datasource's package namespace and prefixes
 * the generated name; `opts.name` used to be taken verbatim, so a caller could
 * persist an unprefixed federated object through `metadata.register` — the one
 * runtime write path with no namespace gate. The override now answers to the
 * SAME rule (loud refusal — the publish pre-flight's treatment of the
 * identical violation — never a silent rewrite).
 *
 * Refusal pins assert the ADR-0112 envelope declaration (`status` + `code`,
 * the #8016 thrown-refusal shape) AND that nothing was persisted or
 * introspected; the message is asserted byte-equal to
 * `validateObjectNamespacePrefix`'s own return, computed — not copied — so the
 * rule keeps exactly one authored message everywhere it fires.
 */
describe('importObject — namespace prefix on the name override (#11061)', () => {
  function makeNamespacedImporter(namespace?: string) {
    const persisted: Array<{ name: string; def: Record<string, unknown> }> = [];
    let introspectCalls = 0;
    const svc = new ExternalDatasourceService({
      introspect: async () => {
        introspectCalls += 1;
        return warehouseSchema();
      },
      getDatasource: async () => ({ name: 'warehouse', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      persistObject: async (name, def) => { persisted.push({ name, def }); },
      getNamespace: async () => namespace,
    });
    return { svc, persisted, introspectCalls: () => introspectCalls };
  }

  it('refuses an unprefixed override with the rule\'s own message — 400 EXTERNAL_IMPORT_ERROR, nothing persisted, nothing introspected', async () => {
    const { svc, persisted, introspectCalls } = makeNamespacedImporter('wh');
    const err = await svc.importObject('warehouse', 'fact_orders', { name: 'orders' }).catch((e) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as { status?: number }).status).toBe(400);
    expect((err as { code?: string }).code).toBe('EXTERNAL_IMPORT_ERROR');
    // Byte-equal to the validator's own authored prescription — one rule, one
    // message, at this gate and the publish gate alike.
    expect((err as Error).message).toBe(validateObjectNamespacePrefix('orders', 'wh'));
    expect((err as Error).message).toContain("Rename it to 'wh_orders'");
    // The service was never persuaded: no persist, and no remote round trip —
    // the verdict needs only the injected namespace read.
    expect(persisted).toHaveLength(0);
    expect(introspectCalls()).toBe(0);
  });

  it('refuses the legacy FQN form (ns__short) with the validator\'s legacy-form message', async () => {
    const { svc, persisted } = makeNamespacedImporter('wh');
    const err = await svc.importObject('warehouse', 'fact_orders', { name: 'wh__orders' }).catch((e) => e);

    expect(err).toBeInstanceOf(Error);
    expect((err as { status?: number }).status).toBe(400);
    expect((err as { code?: string }).code).toBe('EXTERNAL_IMPORT_ERROR');
    expect((err as Error).message).toBe(validateObjectNamespacePrefix('wh__orders', 'wh'));
    expect(persisted).toHaveLength(0);
  });

  it('accepts a compliant override verbatim — no double prefixing, persisted as asked', async () => {
    const { svc, persisted } = makeNamespacedImporter('wh');
    const result = await svc.importObject('warehouse', 'fact_orders', { name: 'wh_orders' });
    expect(result.name).toBe('wh_orders');
    expect(persisted).toHaveLength(1);
    expect(persisted[0].name).toBe('wh_orders');
  });

  it('accepts a sys_* override — the platform-reserved carve-out every gate on this rule shares', async () => {
    const { svc, persisted } = makeNamespacedImporter('wh');
    const result = await svc.importObject('warehouse', 'fact_orders', { name: 'sys_orders' });
    expect(result.name).toBe('sys_orders');
    expect(persisted).toHaveLength(1);
  });

  it('skips the rule when no namespace resolves — an unprefixed override stays accepted (mirrors defineStack)', async () => {
    const { svc, persisted } = makeNamespacedImporter(undefined);
    const result = await svc.importObject('warehouse', 'fact_orders', { name: 'orders' });
    expect(result.name).toBe('orders');
    expect(persisted).toHaveLength(1);
  });

  it('treats a blank namespace as absent — same normalisation as the derived path', async () => {
    const { svc, persisted } = makeNamespacedImporter('   ');
    const result = await svc.importObject('warehouse', 'fact_orders', { name: 'orders' });
    expect(result.name).toBe('orders');
    expect(persisted).toHaveLength(1);
  });

  it('still prefixes the DERIVED name under a namespace when no override is passed', async () => {
    const { svc, persisted } = makeNamespacedImporter('wh');
    const result = await svc.importObject('warehouse', 'fact_orders');
    expect(result.name).toBe('wh_fact_orders');
    expect(persisted).toHaveLength(1);
    expect(persisted[0].name).toBe('wh_fact_orders');
  });

  // The prefix is an address, not a display name.
  it('persists the label the draft of the same table shows, without the prefix', async () => {
    const { svc, persisted } = makeNamespacedImporter('wh');
    const draft = await svc.generateObjectDraft('warehouse', 'fact_orders');
    await svc.importObject('warehouse', 'fact_orders');
    // The caller that sends the draft's own name back gets the same object.
    await svc.importObject('warehouse', 'fact_orders', { name: draft.name });

    expect(draft.name).toBe('wh_fact_orders');
    expect(draft.definition.label).toBe('Fact Orders');
    expect(persisted.map((p) => p.def.label)).toEqual([draft.definition.label, draft.definition.label]);
  });

  it.each([
    ['wh', 'wh_vip_customers', 'Vip Customers'],
    ['wh', 'sys_orders', 'Sys Orders'],
    ['wh', 'wh_', 'Wh'],
    [undefined, 'wh_vip_customers', 'Wh Vip Customers'],
  ])('labels an override from the name after the prefix — namespace %s, name %s', async (namespace, name, label) => {
    const { svc, persisted } = makeNamespacedImporter(namespace);
    await svc.importObject('warehouse', 'fact_orders', { name });
    expect(persisted[0].def.label).toBe(label);
  });

  it('keeps the draft label of a table whose own name already carries the prefix', async () => {
    const { svc, persisted } = makeNamespacedImporter('fact');
    const draft = await svc.generateObjectDraft('warehouse', 'fact_orders');
    await svc.importObject('warehouse', 'fact_orders');
    expect(draft.name).toBe('fact_orders');
    expect(persisted[0].def.label).toBe(draft.definition.label);
  });
});

describe('validateObject', () => {
  const baseObject: ObjectLike = {
    name: 'wh_order',
    datasource: 'warehouse',
    external: { remoteName: 'fact_orders' },
    fields: {
      order_id: { type: 'text' },
      customer_id: { type: 'text' },
      amount: { type: 'number' },
      ordered_at: { type: 'datetime' },
    },
  };

  it('returns ok for a matching federated object', async () => {
    const svc = makeService({ objects: [baseObject] });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(true);
    expect(result.diffs).toHaveLength(0);
  });

  it('reports a type_mismatch error for an incompatible field', async () => {
    const svc = makeService({
      objects: [{ ...baseObject, fields: { ...baseObject.fields, amount: { type: 'datetime' } } }],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(false);
    expect(result.diffs).toContainEqual(
      expect.objectContaining({ kind: 'type_mismatch', column: 'amount', severity: 'error' }),
    );
  });

  it('reports a missing_column error', async () => {
    const svc = makeService({
      objects: [{ ...baseObject, fields: { ...baseObject.fields, nonexistent: { type: 'text' } } }],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(false);
    expect(result.diffs).toContainEqual(
      expect.objectContaining({ kind: 'missing_column', column: 'nonexistent' }),
    );
  });

  it('reports missing_table when the remote table is absent', async () => {
    const svc = makeService({
      objects: [{ ...baseObject, external: { remoteName: 'ghost' } }],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(false);
    expect(result.diffs[0].kind).toBe('missing_table');
  });

  it('treats a managed datasource object as nothing-to-validate', async () => {
    const svc = makeService({
      datasource: { name: 'warehouse', schemaMode: 'managed' },
      objects: [baseObject],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(true);
    expect(result.diffs).toHaveLength(0);
  });

  it('honours columnMap and ignoreColumns', async () => {
    const svc = makeService({
      objects: [
        {
          name: 'wh_order',
          datasource: 'warehouse',
          external: {
            remoteName: 'fact_orders',
            columnMap: { customer_id: 'cust' },
            ignoreColumns: ['metadata'],
          },
          fields: { order_id: { type: 'text' }, cust: { type: 'text' } },
        },
      ],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(true);
  });

  it('flags a lossy mapping as a warning without failing', async () => {
    const svc = makeService({
      objects: [
        {
          name: 'wh_order',
          datasource: 'warehouse',
          external: { remoteName: 'fact_orders' },
          fields: { order_id: { type: 'text' }, metadata: { type: 'text' } },
        },
      ],
    });
    const result = await svc.validateObject('wh_order');
    expect(result.ok).toBe(true);
    expect(result.diffs).toContainEqual(
      expect.objectContaining({ kind: 'type_mismatch', column: 'metadata', severity: 'warning' }),
    );
  });
});

describe('validateAll', () => {
  it('aggregates results across federated objects only', async () => {
    const svc = makeService({
      objects: [
        { name: 'local_thing', datasource: 'default', fields: { id: { type: 'text' } } },
        {
          name: 'wh_order',
          datasource: 'warehouse',
          external: { remoteName: 'fact_orders' },
          fields: { order_id: { type: 'text' }, amount: { type: 'number' } },
        },
      ],
    });
    const report = await svc.validateAll();
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => r.object)).toEqual(['wh_order']);
  });

  /**
   * [commit 735f5c709] Its card's measured defect, reproduced: an introspector throwing
   * `connect ECONNREFUSED 10.0.0.5:5432` used to come back as
   * `kind: 'missing_table'` — indistinguishable from a genuinely dropped
   * table, and an abort under the boot gate's default `onMismatch: 'fail'`.
   * Maintainer ruling 2026-08-23: a throw is classified as the distinct
   * `unreachable` kind. The row stays non-`ok` (silently `ok: true` for an
   * object nobody could validate would be the invent-an-answer failure), and
   * the connection error's text is carried in `actual`.
   */
  it('classifies a per-object throw as `unreachable`, never `missing_table` (#11166)', async () => {
    const objects: ObjectLike[] = [
      {
        name: 'wh_a_orders',
        datasource: 'wh_a',
        external: { remoteName: 'orders' },
        fields: { order_id: { type: 'text' } },
      },
    ];
    const svc = new ExternalDatasourceService({
      introspect: async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:5432');
      },
      getDatasource: async () => ({ name: 'wh_a', schemaMode: 'external' }),
      getObject: async (n) => objects.find((o) => o.name === n),
      listObjects: async () => objects,
      logger: { warn: () => {} },
    });

    const report = await svc.validateAll();

    expect(report.ok).toBe(false);
    expect(report.results).toEqual([
      {
        ok: false,
        datasource: 'wh_a',
        object: 'wh_a_orders',
        diffs: [
          {
            kind: 'unreachable',
            remoteName: 'orders',
            actual: 'connect ECONNREFUSED 10.0.0.5:5432',
            severity: 'error',
          },
        ],
      },
    ]);
  });

  /**
   * [commit 735f5c709] The other half of the distinction: a table genuinely absent from
   * a schema that WAS read stays `missing_table` — the classification change
   * must not blur the measured fact into the indeterminate kind.
   */
  it('still reports `missing_table` for a table absent from a successfully read schema', async () => {
    const svc = makeService({
      objects: [
        {
          name: 'wh_order',
          datasource: 'warehouse',
          external: { remoteName: 'ghost' },
          fields: { order_id: { type: 'text' } },
        },
      ],
    });
    const report = await svc.validateAll();
    expect(report.ok).toBe(false);
    expect(report.results[0].diffs).toEqual([
      expect.objectContaining({ kind: 'missing_table', severity: 'error' }),
    ]);
  });
});

/**
 * [commit e634ecf6a] `validateDatasource` — the same sweep, scoped to one datasource.
 *
 * The card it closes is a COST/SHAPE defect, not a wrong answer:
 * `POST /datasources/:name/external/validate` used to run `validateAll()` and
 * post-filter the report, so a URL-scoped request drove a live
 * `introspect(datasource)` against EVERY federated datasource and discarded
 * most of what it measured. So the assertions below are about the introspection
 * CALL RECORD — a test comparing only returned rows would have passed before
 * the method existed, since post-filtering already produced the right rows.
 *
 * Every case also pins the rows against `validateAll()` filtered the old way:
 * "same answer, less work" is one claim, and the equivalence half is what keeps
 * the selection predicate (federated AND bound to this datasource) from
 * drifting away from the sweep's.
 */
describe('validateDatasource', () => {
  /** Three datasources — with one, "scoped" and "all" are the same reading. */
  const DATASOURCES = ['wh_a', 'wh_b', 'wh_c'];

  const REMOTE: IntrospectedSchema = {
    dialect: 'postgres',
    introspectedAt: '2026-08-21T00:00:00.000Z',
    tables: {
      orders: {
        name: 'orders',
        indexes: [],
        columns: [{ name: 'order_id', type: 'text', nullable: false, primaryKey: true }],
      },
    },
  };

  /**
   * One federated object per datasource, one local object, and one object that
   * is federated by its `external` binding while sitting on the DEFAULT
   * datasource — the edge where "bound to `:name`" and "federated" come apart,
   * and the reason the scoped filter cannot simply be `datasource === name`.
   */
  const OBJECTS: ObjectLike[] = [
    ...DATASOURCES.map((ds) => ({
      name: `${ds}_orders`,
      datasource: ds,
      external: { remoteName: 'orders' },
      fields: { order_id: { type: 'text' } },
    })),
    { name: 'local_thing', datasource: 'default', fields: { id: { type: 'text' } } },
    {
      name: 'default_bound_orders',
      datasource: 'default',
      external: { remoteName: 'orders' },
      fields: { order_id: { type: 'text' } },
    },
  ];

  function makeMulti(opts: { unreachable?: readonly string[] } = {}) {
    const introspected: string[] = [];
    const unreachable = new Set(opts.unreachable ?? []);
    const svc = new ExternalDatasourceService({
      introspect: async (datasource: string) => {
        introspected.push(datasource);
        if (unreachable.has(datasource)) throw new Error(`connect ECONNREFUSED (${datasource})`);
        return REMOTE;
      },
      getDatasource: async (name: string) =>
        DATASOURCES.includes(name) ? { name, schemaMode: 'external' } : undefined,
      getObject: async (name: string) => OBJECTS.find((o) => o.name === name),
      listObjects: async () => OBJECTS,
      logger: { warn: () => {} },
    });
    return { svc, introspected };
  }

  /** What the route computed before commit e634ecf6a: the whole sweep, filtered afterwards. */
  async function sweptThenFiltered(datasource: string, opts?: { unreachable?: readonly string[] }) {
    const { svc, introspected } = makeMulti(opts);
    const report = await svc.validateAll();
    return {
      results: report.results.filter((r) => r.datasource === datasource),
      introspected,
    };
  }

  it('introspects only the named datasource', async () => {
    expect(DATASOURCES.length).toBeGreaterThan(1);
    const { svc, introspected } = makeMulti();

    const report = await svc.validateDatasource('wh_a');

    expect(introspected).toEqual(['wh_a']);
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => r.object)).toEqual(['wh_a_orders']);
  });

  it('returns exactly the rows the whole-farm sweep would have kept', async () => {
    const { svc } = makeMulti();
    for (const ds of DATASOURCES) {
      const scoped = await svc.validateDatasource(ds);
      const swept = await sweptThenFiltered(ds);
      expect(scoped.results).toEqual(swept.results);
      expect(scoped.ok).toBe(swept.results.every((r) => r.ok));
      // The sweep really was wider — otherwise the line above is vacuous.
      expect(swept.introspected.length).toBeGreaterThan(1);
    }
  });

  it('keeps the federated-only predicate: a `default`-bound external object is the default datasource\'s row', async () => {
    const { svc } = makeMulti();

    const scoped = await svc.validateDatasource('default');
    const swept = await sweptThenFiltered('default');

    // `local_thing` is not federated and appears in neither reading;
    // `default_bound_orders` is federated and appears in both.
    expect(scoped.results.map((r) => r.object)).toEqual(['default_bound_orders']);
    expect(scoped.results).toEqual(swept.results);
  });

  it('never touches an unrelated unreachable remote', async () => {
    const opts = { unreachable: ['wh_b'] } as const;
    const { svc, introspected } = makeMulti(opts);

    const report = await svc.validateDatasource('wh_a');

    expect(introspected).toEqual(['wh_a']);
    expect(report.ok).toBe(true);
    expect(report.results).toEqual((await sweptThenFiltered('wh_a', opts)).results);
  });

  it('keeps the per-object failure row the sweep produces', async () => {
    const opts = { unreachable: ['wh_b'] } as const;
    const { svc, introspected } = makeMulti(opts);

    const report = await svc.validateDatasource('wh_b');

    // The scoped path still turns a per-object throw into a row rather than
    // rejecting the whole report — the sweep's `catch`, not a second one.
    // [commit 735f5c709] The row's kind is `unreachable` (the fixture's introspector
    // threw a connection error), no longer the invented `missing_table`.
    expect(introspected).toEqual(['wh_b']);
    expect(report.ok).toBe(false);
    expect(report.results).toEqual((await sweptThenFiltered('wh_b', opts)).results);
    expect(report.results[0]).toMatchObject({
      ok: false,
      datasource: 'wh_b',
      object: 'wh_b_orders',
      diffs: [expect.objectContaining({ kind: 'unreachable', severity: 'error' })],
    });
  });

  it('answers an empty report for a saved datasource nothing is bound to — and introspects nothing', async () => {
    const introspected: string[] = [];
    const svc = new ExternalDatasourceService({
      introspect: async (datasource: string) => {
        introspected.push(datasource);
        return REMOTE;
      },
      getDatasource: async (name: string) => (name === 'wh_empty' ? { name, schemaMode: 'external' } : undefined),
      getObject: async () => undefined,
      listObjects: async () => OBJECTS,
    });

    const report = await svc.validateDatasource('wh_empty');

    expect(report).toEqual({ ok: true, results: [] });
    expect(introspected).toEqual([]);
  });

  // [#27696] A name with no saved datasource is not a datasource with nothing
  // federated: it is the 404 every by-name door answers, thrown before
  // anything is listed or introspected.
  it('throws the 404 datasourceNotFoundError for a name that resolves no saved datasource', async () => {
    let listed = 0;
    const introspected: string[] = [];
    const svc = new ExternalDatasourceService({
      introspect: async (datasource: string) => {
        introspected.push(datasource);
        return REMOTE;
      },
      getDatasource: async () => undefined,
      getObject: async () => undefined,
      listObjects: async () => {
        listed++;
        return OBJECTS;
      },
    });

    const thrown = await svc.validateDatasource('no_such_ds').catch((err: unknown) => err);

    expect(thrown).toMatchObject({
      status: 404,
      code: 'RESOURCE_NOT_FOUND',
      message: datasourceNotFoundError('no_such_ds').message,
    });
    expect({ listed, introspected }).toEqual({ listed: 0, introspected: [] });
  });
});

/**
 * [commit 29d067646] Per-sweep introspection memo — the CALL COUNT is the deliverable.
 *
 * `validateObject` reads the live remote schema on every call, so a sweep over
 * M federated objects on one datasource used to perform M concurrent
 * `introspect(datasource)` round-trips against the same remote. The fix
 * threads a per-call memo through `validateAll`/`validateDatasource`: one live
 * read per datasource per sweep.
 *
 * The memo's LIFETIME is the other half of the contract, and the harder one:
 * per call, never per instance. A `Map` cached on the service would pass every
 * counting assertion a per-call memo passes — only the second-sweep cases
 * below (a fresh read per sweep, and a remote change visible to the next
 * sweep) tell them apart. Do not weaken those to "at least once".
 */
describe('per-sweep introspection memo [#10962]', () => {
  const M_DATASOURCE = 'wh';
  const SIDE_DATASOURCE = 'wh_b';

  /** M > 1 objects on one datasource — the population the memo collapses. */
  const OBJECTS: ObjectLike[] = [
    ...['wh_orders_a', 'wh_orders_b', 'wh_orders_c'].map((name) => ({
      name,
      datasource: M_DATASOURCE,
      external: { remoteName: 'orders' },
      fields: { order_id: { type: 'text' } },
    })),
    {
      name: 'side_orders',
      datasource: SIDE_DATASOURCE,
      external: { remoteName: 'orders' },
      fields: { order_id: { type: 'text' } },
    },
  ];

  function makeCounting(opts: { unreachable?: readonly string[] } = {}) {
    const introspected: string[] = [];
    const unreachable = new Set(opts.unreachable ?? []);
    let tables: IntrospectedSchema['tables'] = {
      orders: {
        name: 'orders',
        indexes: [],
        columns: [{ name: 'order_id', type: 'text', nullable: false, primaryKey: true }],
      },
    };
    const svc = new ExternalDatasourceService({
      introspect: async (datasource: string) => {
        introspected.push(datasource);
        if (unreachable.has(datasource)) throw new Error(`connect ECONNREFUSED (${datasource})`);
        return { dialect: 'postgres', introspectedAt: '2026-08-23T00:00:00.000Z', tables };
      },
      getDatasource: async (name: string) =>
        [M_DATASOURCE, SIDE_DATASOURCE].includes(name) ? { name, schemaMode: 'external' } : undefined,
      getObject: async (name: string) => OBJECTS.find((o) => o.name === name),
      listObjects: async () => OBJECTS,
      logger: { warn: () => {} },
    });
    return {
      svc,
      introspected,
      /** Simulate the remote dropping its tables between sweeps. */
      dropRemoteTables: () => {
        tables = {};
      },
    };
  }

  it('validateAll reads each datasource once per sweep — M objects, one live read', async () => {
    // The claim is only non-vacuous when M really exceeds 1.
    expect(OBJECTS.filter((o) => o.datasource === M_DATASOURCE).length).toBeGreaterThan(1);
    const { svc, introspected } = makeCounting();

    const report = await svc.validateAll();

    expect([...introspected].sort()).toEqual([M_DATASOURCE, SIDE_DATASOURCE]);
    expect(report.ok).toBe(true);
    expect(report.results).toHaveLength(OBJECTS.length);
  });

  it('validateDatasource reads its datasource once for M objects', async () => {
    const { svc, introspected } = makeCounting();

    const report = await svc.validateDatasource(M_DATASOURCE);

    expect(introspected).toEqual([M_DATASOURCE]);
    expect(report.ok).toBe(true);
    expect(report.results).toHaveLength(3);
  });

  it('a second sweep reads live again — the memo is per call, not a service-instance cache', async () => {
    const { svc, introspected, dropRemoteTables } = makeCounting();

    const first = await svc.validateAll();
    expect(first.ok).toBe(true);
    expect(introspected.filter((d) => d === M_DATASOURCE)).toHaveLength(1);

    // The remote changes between sweeps. A per-instance cache would keep the
    // counting pin above green while answering this sweep from last sweep's
    // schema — stale `ok: true` — which is exactly what this case refuses.
    dropRemoteTables();
    const second = await svc.validateAll();

    expect(introspected.filter((d) => d === M_DATASOURCE)).toHaveLength(2);
    expect(second.ok).toBe(false);
    for (const r of second.results) {
      expect(r.ok).toBe(false);
      expect(r.diffs[0]).toMatchObject({ kind: 'missing_table', severity: 'error' });
    }
  });

  it('direct validateObject stays live: two calls are two reads, and a remote change is seen', async () => {
    const { svc, introspected, dropRemoteTables } = makeCounting();

    const before = await svc.validateObject('wh_orders_a');
    expect(before.ok).toBe(true);

    dropRemoteTables();
    const after = await svc.validateObject('wh_orders_a');

    expect(introspected).toEqual([M_DATASOURCE, M_DATASOURCE]);
    expect(after.ok).toBe(false);
    expect(after.diffs[0]).toMatchObject({ kind: 'missing_table', severity: 'error' });
  });

  it('one unreachable remote costs ONE connection attempt and still yields a failure row per object', async () => {
    const { svc, introspected } = makeCounting({ unreachable: [M_DATASOURCE] });

    const report = await svc.validateDatasource(M_DATASOURCE);

    expect(introspected).toEqual([M_DATASOURCE]);
    expect(report.ok).toBe(false);
    expect(report.results).toHaveLength(3);
    for (const r of report.results) {
      expect(r).toMatchObject({
        ok: false,
        datasource: M_DATASOURCE,
        diffs: [
          expect.objectContaining({
            // [commit 735f5c709] A throw out of introspect is `unreachable`, never an
            // invented `missing_table` — this pin is about the COUNT (one
            // shared connection attempt), and rides the kind ruling as-is.
            kind: 'unreachable',
            severity: 'error',
            actual: `connect ECONNREFUSED (${M_DATASOURCE})`,
          }),
        ],
      });
    }
  });
});

describe('refreshCatalog', () => {
  it('produces a snapshot with suggested field types', async () => {
    const svc = makeService();
    const catalog = await svc.refreshCatalog('warehouse');
    expect(catalog.datasource).toBe('warehouse');
    expect(catalog.name).toBe('warehouse_catalog');
    const orders = catalog.tables.find((t) => t.remoteName === 'fact_orders')!;
    expect(orders.columns.find((c) => c.name === 'amount')?.suggestedFieldType).toBe('number');
    // Canonicalised through the Zod schema: primaryKey default applied.
    expect(orders.columns.find((c) => c.name === 'order_id')?.primaryKey).toBe(true);
    expect(orders.columns.find((c) => c.name === 'amount')?.primaryKey).toBe(false);
  });

  it('persists the snapshot as an external_catalog record when a store is wired', async () => {
    const persisted: unknown[] = [];
    const svc = new ExternalDatasourceService({
      introspect: async () => warehouseSchema(),
      getDatasource: async () => ({ name: 'warehouse', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      persistCatalog: async (c) => {
        persisted.push(c);
      },
    });
    const catalog = await svc.refreshCatalog('warehouse');
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toBe(catalog);
    expect((persisted[0] as { name: string }).name).toBe('warehouse_catalog');
  });

  it('still returns the snapshot when persistence throws (best-effort cache)', async () => {
    const svc = new ExternalDatasourceService({
      introspect: async () => warehouseSchema(),
      getDatasource: async () => ({ name: 'warehouse', schemaMode: 'external' }),
      getObject: async () => undefined,
      listObjects: async () => [],
      persistCatalog: async () => {
        throw new Error('metadata store is read-only');
      },
      logger: { warn: () => {} },
    });
    const catalog = await svc.refreshCatalog('warehouse');
    expect(catalog.name).toBe('warehouse_catalog');
  });
});
