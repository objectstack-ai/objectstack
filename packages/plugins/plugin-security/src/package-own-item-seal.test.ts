// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D1/D2, ADR-0131 D6, ADR-0146 D2, #34402 ruling A 7666203447: the
 * write side] The save, publish, restore and delete doors judge a package's
 * write of its OWN item of a sealed package-scoped type by `(package, name)`,
 * with the one verdict the reads and the registry slot ask
 * (`isOwnPackageItem` / `isOwnPackageItemRow`, `protocol-own-package-item.ts`).
 *
 * Package `crm` (namespace `crm`) ships an item X of type T. Package `hr`, of
 * another namespace and with no claim on crm, then writes its own X of type T
 * through the metadata door. Install already lets both namespaces ship X; the
 * write overrides nothing crm ships.
 *
 * FROM (`main` b5470232, measured): every such save, draft save and publish
 * was refused `NOT_OVERRIDABLE` / 403 by the seal, the removal of a stored X
 * of a type with no overlay channel too on an environment kernel, and the
 * item's face reported it locked. Only `permission` was judged by package
 * (#34226), and its face was locked as well. TO: they land as hr's own X,
 * crm's X is unchanged and still sealed, and the face at hr's address says
 * editable and deletable.
 *
 * Every write that does reach crm's X is judged as before: one naming no
 * package, one addressed to crm, to crm's customization pair, to a co-owner of
 * crm's namespace, to a package with no namespace, to a package the registry
 * does not list, to a dependent of crm on a type a declared override applies
 * to (ADR-0146 D2), and a stored row whose body declares `overrides`. A
 * code-only type (no runtime create) is no own-item type: its stored rows are
 * declined by the reads, and its write stays sealed by name.
 *
 * The composition is the real protocol on an ENVIRONMENT kernel (the removal
 * door runs there) and the real `SchemaRegistry`, both read from source
 * (`vitest.config.ts`), over this file's fake engine. Each case runs in both
 * registration orders: crm's X registered before hr installs, and after. The
 * permission-set half, with its lock gate, is
 * `packaged-permission-set-lock-gate.test.ts`; the reads are
 * `package-own-item-reads.test.ts`.
 */

import { afterEach, describe, it, expect } from 'vitest';
// The producer's OWN write-verb dispatch decisions, so this fake engine cannot
// accept a call ObjectQL refuses (`check:engine-double-contract`).
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
  PACKAGE_SCOPED_TYPES,
  PLATFORM_REQUESTED_READ_NAMES_BY_TYPE,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from '@objectstack/objectql';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed, getOverrideTypeClassification } from '@objectstack/spec/kernel';
import { PLATFORM_AGENT_NAMES } from '@objectstack/core';

type Row = Record<string, unknown>;

/** Enough storage for the save, publish, restore and delete paths, keyed by address (package included). */
function makeFakeEngine(registry: unknown) {
  const rows = new Map<string, Row>();
  const historyRows: Row[] = [];
  const keyOf = (w: Row) => `${String(w.type)}|${String(w.name)}|${String(w.package_id ?? '')}|${String(w.state ?? 'active')}`;
  const meets = (r: Row, where?: Row) => Object.entries(where ?? {})
    .every(([k, v]) => (v !== null && typeof v === 'object') || (r[k] ?? null) === v);
  const tableRows = (table: string) => [...rows.values()].filter((r) => (r.__table ?? 'sys_metadata') === table);
  const findRow = (where: Row) => {
    for (const [key, row] of rows) if (where.id !== undefined ? row.id === where.id : meets(row, where)) return { key, row };
    return null;
  };
  return {
    rows,
    historyRows,
    registry,
    async find(table: string, opts?: { where?: Row; limit?: number }) {
      const found = table === 'sys_metadata_history'
        ? historyRows.filter((h) => meets(h, opts?.where))
        : tableRows(table).filter((r) => meets(r, opts?.where));
      return typeof opts?.limit === 'number' ? found.slice(0, opts.limit) : found;
    },
    async findOne(table: string, opts: { where: Row }) {
      assertEngineFindOnePredicate(table, opts);
      if (table === 'sys_metadata_history') return historyRows.find((h) => meets(h, opts.where)) ?? null;
      return tableRows(table).find((r) => (opts.where.id !== undefined ? r.id === opts.where.id : meets(r, opts.where))) ?? null;
    },
    async insert(table: string, data: Row) {
      if (table === 'sys_metadata_history') {
        const h: Row = { id: `h_${historyRows.length + 1}`, ...data };
        historyRows.push(h);
        return { id: h.id as string };
      }
      const row: Row = { id: `r_${rows.size + 1}`, __table: table, ...data };
      rows.set(table === 'sys_metadata' ? keyOf(row) : `${table}|${String(row.id)}`, row);
      return { id: row.id as string };
    },
    async update(_table: string, data: Row, opts: { where: Row }) {
      assertEngineUpdateDispatch(data, opts);
      const found = findRow(opts.where);
      if (!found) throw new Error('not found');
      rows.delete(found.key);
      const next = { ...found.row, ...data };
      rows.set((next.__table ?? 'sys_metadata') === 'sys_metadata' ? keyOf(next) : found.key, next);
      return { id: found.row.id as string };
    },
    async delete(_table: string, opts: { where: Row }) {
      assertEngineDeleteDispatch(opts);
      const found = findRow(opts.where);
      if (!found) return { deleted: 0 };
      rows.delete(found.key);
      return { deleted: 1 };
    },
    async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
      return cb(undefined, { owned: true });
    },
  };
}

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
const FIN = 'com.qa.fin';
/** A second package of the `crm` namespace: it shares crm's X (ADR-0150 D2). */
const CRM_TWO = 'com.qa.crm_two';
/** crm's customization pair, with a namespace of its own. */
const CRM_PAIR = `${CRM}.custom`;
/** A package of its own namespace that depends on crm (ADR-0146 D2: inside crm's closure). */
const DEP = 'com.qa.dep';
/** A package that declares no namespace: it meets every holder (ADR-0150 D2). */
const NO_NS = 'com.qa.nons';
/** A package id the registry does not list. */
const UNLISTED = 'com.qa.unlisted';
/** A package of its own namespace with no claim on crm: the store's row of it judged below. */
const STR = 'com.qa.str';
const NS: Record<string, string | undefined> = {
  [CRM]: 'crm', [HR]: 'hr', [FIN]: 'fin', [CRM_TWO]: 'crm', [CRM_PAIR]: 'crmx', [DEP]: 'dep', [NO_NS]: undefined, [STR]: 'str',
};
const DEPENDS_ON_CRM = new Set([CRM_TWO, DEP]);
const X = 'qa_shared_x';
const ENV = 'env_qa';

type Order = 'shipped first' | 'shipped last';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];

const REGISTRY_ENTRY = (type: string) => (DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean; allowRuntimeCreate?: boolean }>)
  .find((entry) => entry.type === type);
/** No runtime create: no item of the type is authored as a stored row. */
const isCodeOnly = (type: string) => REGISTRY_ENTRY(type)?.allowRuntimeCreate === false;
/** A type whose stored overlay row's removal is repair (#6960: `supportsOverlay`). */
const mergesOverlay = (type: string) => (REGISTRY_ENTRY(type) as { supportsOverlay?: boolean } | undefined)?.supportsOverlay === true;
/** A type a declared override applies to: a dependent's item of a base item's name is refused (ADR-0146 D2). */
const isOverridable = (type: string) => getOverrideTypeClassification(type as never)?.disposition === 'overridable';

/**
 * The types a package's own write is judged for, DERIVED from the registry as
 * the protocol derives them (`OWN_PACKAGE_ITEM_TYPES`,
 * `protocol-own-package-item.ts`): every package-scoped type the registry
 * does not open to an environment overlay, less the code-only types. A type
 * that joins the package-scoped list, or is sealed later, is judged here with
 * no edit, and a type whose own write does not land reddens its row.
 */
const OVERLAY_TYPES = new Set((DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean }>)
  .filter((entry) => entry.allowEnvironmentOverlay === true).map((entry) => entry.type));
const SEALED_TYPES: readonly string[] = PACKAGE_SCOPED_TYPES.filter((type) => !OVERLAY_TYPES.has(type));
const OWN_ITEM_TYPES: readonly string[] = SEALED_TYPES.filter((type) => !isCodeOnly(type));
const CODE_ONLY_TYPES: readonly string[] = SEALED_TYPES.filter(isCodeOnly);

/** A spec-valid body per type, over the create seed where the type has one. */
const BODY: Record<string, Row> = {
  // Names no object: the create seed's placeholder object is one no package here ships.
  page: { type: 'home', object: undefined, regions: [{ name: 'main', components: [{ type: 'element:text', properties: { content: 'Hello' } }] }] },
  action: { type: 'script', body: { language: 'expression', source: '1 + 1' } },
  dataset: { object: 'sys_user', dimensions: [], measures: [] },
  book: { groups: [] },
  permission: { objects: {} },
  tool: { description: 'p', parameters: {}, binding: { type: 'flow', name: 'qa_probe_flow' }, effect: 'write' },
  skill: { description: 'p', instructions: 'do it', tools: [] },
  flow: { type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }], edges: [{ id: 'e1', source: 'start', target: 'end' }] },
  hook: { object: 'sys_user', events: ['beforeInsert'], body: { language: 'expression', source: 'true' } },
  webhook: { object: 'sys_user', triggers: ['create'], url: 'https://example.com/hook' },
  connector: { type: 'saas' },
  analytics_cube: { sql: 'select 1', measures: {}, dimensions: {} },
  ai_context: { object: 'sys_user', fields: ['name'] },
  knowledge_source: { source: { kind: 'object', object: 'hr_kb', content: ['title'] } },
  agent: { instructions: 'do it', skills: [] },
  // [ADR-0153 D11] The one run form a stored job has.
  job: { schedule: { type: 'interval', intervalMs: 60_000 }, pull: { mapping: 'qa_probe_mapping' } },
};
const bodyOf = (type: string, name: string, caption: string): Row => {
  const body: Row = { ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(BODY[type] ?? {}), name };
  // A cube's caption key is `title`; every other type here takes `label`.
  if (type === 'analytics_cube') body.title = caption;
  else body.label = caption;
  return body;
};
const captionOf = (row: Row | undefined) => {
  const body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) as Row : row;
  return body?.label ?? body?.title;
};

type Proto = {
  saveMetaItem(req: Row): Promise<unknown>;
  publishMetaItem(req: Row): Promise<unknown>;
  getMetaItem(req: Row): Promise<{ item?: unknown; editable?: boolean; deletable?: boolean } | null>;
  getMetaItemLayered(req: Row): Promise<{ editable?: boolean; deletable?: boolean }>;
  packagedBaseRefusal(req: Row): Error | null;
  rollbackMetaItem(req: Row): Promise<unknown>;
  deleteMetaItem(req: Row): Promise<{ success: boolean; reset?: boolean; message?: string }>;
  deletePackage(req: Row): Promise<{ success?: boolean; deleted?: unknown; failed?: Array<{ name?: string; code?: string }> }>;
  loadMetaFromDb(): Promise<unknown>;
  promoteDraftForPublish(req: { name: string; judgeOnly?: boolean }): Promise<unknown>;
  publishPackageDrafts(req: { packageId: string }): Promise<{ outcome: string; failed: Array<{ name: string; code?: string }> }>;
  revertCommit(req: { commitId: string; packageId?: string }): Promise<{ reverted: Array<{ type: string; name: string; action: string }>; failed: Array<{ type: string; name: string; code?: string }> }>;
};

/** [ADR-0153 D11] The host schedules stored jobs: without this projector the save door answers a `job` 501. */
const schedulesJobs = (protocol: unknown) =>
  (protocol as ObjectStackProtocolImplementation).registerMutationProjector('job', async () => undefined);

/** The composition: `shippers` ship X of `type` (its body carrying `shipExtra`), every package of {@link NS} installed, in `order`, on an environment kernel. */
function composition(type: string, order: Order, shippers: readonly string[] = [CRM], shipExtra: Row = {}) {
  const registry = new SchemaRegistry();
  registry.logLevel = 'silent';
  const install = (id: string) => registry.installPackage(
    {
      id, name: id, version: '1.0.0', type: 'app',
      ...(NS[id] !== undefined ? { namespace: NS[id] } : {}),
      ...(DEPENDS_ON_CRM.has(id) ? { dependencies: { [CRM]: '^1.0.0' } } : {}),
    } as never,
    'authored',
  );
  const ship = () => {
    for (const id of shippers) registry.registerItem(type as never, { ...bodyOf(type, X, `Shipped by ${NS[id]}`), ...shipExtra } as never, 'name' as never, id);
  };
  // What hr's own bodies refer to: an object of hr's (a knowledge source's
  // root) and a flow of hr's (a tool's binding).
  const hrSupport = () => {
    registry.registerObject({ name: 'hr_kb', label: 'KB', fields: { title: { type: 'text', label: 'Title' } } } as never, HR, 'hr', 'own');
    registry.registerItem('flow' as never, bodyOf('flow', 'qa_probe_flow', 'Probe') as never, 'name' as never, HR);
  };
  if (order === 'shipped first') {
    for (const id of shippers) install(id);
    ship();
    for (const id of Object.keys(NS)) if (!shippers.includes(id)) install(id);
    hrSupport();
  } else {
    for (const id of Object.keys(NS)) install(id);
    hrSupport();
    ship();
  }
  const engine = makeFakeEngine(registry);
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), ENV) as unknown as Proto;
  schedulesJobs(protocol);
  return { registry, engine, protocol };
}

const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
const envelope = (err: unknown) => (err === null || err === undefined ? null : [(err as { code?: unknown })?.code, (err as { status?: unknown })?.status]);
const metaRows = (engine: ReturnType<typeof makeFakeEngine>) => [...engine.rows.values()].filter((r) => r.__table === 'sys_metadata');
const stored = (engine: ReturnType<typeof makeFakeEngine>) => metaRows(engine)
  .map((r) => ({ name: r.name, package_id: r.package_id, state: r.state, caption: captionOf(r) }));
/** crm's shipped X, as the registry serves it: unchanged by every write below. */
const crmShipped = (registry: SchemaRegistry, type: string) => captionOf(registry.getArtifactItem(type as never, X, CRM) as Row | undefined);
/** The face of a read at `packageId`'s address: `[editable, deletable]`. */
const faceAt = async (protocol: Proto, type: string, packageId?: string) => {
  const read = await protocol.getMetaItem({ type, name: X, ...(packageId ? { packageId } : {}) });
  return [read?.editable, read?.deletable];
};
/** A stored row laid down by the store's own write, as before any door judged it. */
const storeRow = (engine: ReturnType<typeof makeFakeEngine>, type: string, packageId: string | null, body: Row) => engine.insert('sys_metadata', {
  type, name: body.name, organization_id: null, package_id: packageId, metadata: JSON.stringify(body), state: 'active', version: 1, checksum: `c_${String(packageId)}`,
});

afterEach(() => {
  delete process.env.OS_METADATA_WRITABLE;
  resetEnvWritableMetadataTypes();
  (ObjectStackProtocolImplementation as unknown as { resetEnvWritableCache(): void }).resetEnvWritableCache();
});

// ─────────────────────────────────────────────────────────────────────────────
// The enumeration: derived, so a type sealed later is judged without a code edit
// ─────────────────────────────────────────────────────────────────────────────

describe('[#34402] the types a package\'s own write is judged for', () => {
  it('are every package-scoped type the registry does not open to an overlay, less the code-only types, the registry-less sealed types included', () => {
    // The three overlay types are never sealed, so never judged here.
    for (const type of ['dashboard', 'report', 'email_template']) {
      expect(PACKAGE_SCOPED_TYPES).toContain(type);
      expect(SEALED_TYPES).not.toContain(type);
    }
    // Sealed types with no static registry row are judged too: the seal reads them as sealed.
    for (const type of ['webhook', 'connector', 'analytics_cube']) {
      expect(REGISTRY_ENTRY(type)).toBeUndefined();
      expect(OWN_ITEM_TYPES).toContain(type);
    }
    // A code-only type is sealed and is no own-item type (the reads decline its rows).
    expect(CODE_ONLY_TYPES.length).toBeGreaterThan(0);
    for (const type of CODE_ONLY_TYPES) expect(OWN_ITEM_TYPES).not.toContain(type);
  });

  it.each(SEALED_TYPES.map((type) => [type]))('%s is sealed: a save of crm\'s X naming no package, or naming crm, is refused by the seal', (type) => {
    const { protocol } = composition(type, 'shipped first');
    expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'save' }))).toEqual(['NOT_OVERRIDABLE', 403]);
    expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'save', packageId: CRM }))).toEqual(['NOT_OVERRIDABLE', 403]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Per type: hr's own X lands; every write that reaches crm's X is judged as before
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The addresses a write of X is judged at, beside hr's own: each reaches crm's
 * X (a pair, a package that meets crm, a dependent on an overridable type) or
 * is refused by a door before the seal, and answers what it answered on
 * `main`, where the seal and the removal seal judged the name alone. The
 * removal verdict is asserted equal to the name-wide one, which is `main`'s.
 */
const CONTROL_ADDRESSES = (type: string): ReadonlyArray<readonly [string, string | undefined, readonly string[]]> => [
  ['naming no package', undefined, [CRM]],
  ['addressed to crm', CRM, [CRM]],
  ['addressed to crm\'s customization pair (another namespace)', CRM_PAIR, [CRM]],
  ['addressed to a co-owner of crm\'s namespace', CRM_TWO, [CRM]],
  ['addressed to a co-owner of crm\'s namespace, fin also shipping X', CRM_TWO, [FIN, CRM]],
  ['addressed to a package with no namespace', NO_NS, [CRM]],
  ...(isOverridable(type) ? [['addressed to a dependent of crm (ADR-0146 D2)', DEP, [CRM]] as const] : []),
];

describe('[#34402] a package saves, publishes and deletes its own item X of a sealed package-scoped type beside another namespace\'s shipped X', () => {
  for (const order of ORDERS) {
    for (const type of OWN_ITEM_TYPES) {
      it(`${order} · ${type}: hr's own X saves and lands at hr's address, its face says editable, crm's X unchanged and sealed (FROM NOT_OVERRIDABLE, face locked)`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
        expect(await faceAt(protocol, type, HR), 'the face at hr\'s address').toEqual([true, true]);
        // crm's X is still sealed after hr's lands, and its face says so.
        expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'save', packageId: CRM }))).toEqual(['NOT_OVERRIDABLE', 403]);
        expect((await faceAt(protocol, type, CRM))[0], 'the face at crm\'s address').toBe(false);
      }, 30_000);

      it(`${order} · ${type}: hr's own X saved as a draft, then published, lands active at hr's address (FROM NOT_OVERRIDABLE)`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, mode: 'draft' }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'draft', caption: 'hr' }]);
        expect(await settle(protocol.publishMetaItem({ type, name: X, packageId: HR }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      it(`${order} · ${type}: deleting hr's own X removes it, crm's X unchanged (FROM NOT_OVERRIDABLE on a type with no overlay channel)`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }))).toBeNull();
        const res = await protocol.deleteMetaItem({ type, name: X, packageId: HR });
        expect(res.success).toBe(true);
        expect(res.message).not.toContain('artifact default');
        expect(metaRows(engine)).toEqual([]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      it(`${order} · ${type}: with crm AND fin shipping X, hr's own X still lands: every shipper is judged`, async () => {
        const { engine, protocol } = composition(type, order, [CRM, FIN]);
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
      }, 30_000);

      it.each(CONTROL_ADDRESSES(type))(`${order} · ${type}: CONTROL — a write of X %s is judged as before, nothing written`, async (_how, packageId, shippers) => {
        const { engine, protocol } = composition(type, order, shippers);
        for (const mode of ['active', 'draft'] as const) {
          const err = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'x'), ...(packageId ? { packageId } : {}), ...(mode === 'draft' ? { mode } : {}) }));
          expect(envelope(err), mode).toEqual(['NOT_OVERRIDABLE', 403]);
          // [ADR-0146 D2] A dependent's one fix is a new name: the sentence says so, and names crm's pair.
          if (packageId === DEP) expect((err as Error).message, mode).toContain(`only '${CRM_PAIR}' may declare an override of '${CRM}'`);
        }
        expect(metaRows(engine)).toEqual([]);
        // The removal seal at this address answers the name-wide verdict, `main`'s.
        expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'delete', ...(packageId ? { packageId } : {}) })))
          .toEqual(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'delete' })));
      }, 30_000);

      it(`${order} · ${type}: CONTROL — a package the registry does not list is refused before the seal, as before`, async () => {
        const { engine, protocol } = composition(type, order);
        const err = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'x'), packageId: UNLISTED }));
        expect(envelope(err)).toEqual(type === 'flow' ? ['NOT_OVERRIDABLE', 403] : ['WRITABLE_PACKAGE_REQUIRED', 422]);
        expect(metaRows(engine)).toEqual([]);
      }, 30_000);

      // [#6960] A type whose overlay merges at read (`supportsOverlay`) lets
      // the row's removal through as repair, on `main` as here; every other
      // type keeps the sealed removal.
      it(`${order} · ${type}: CONTROL — a stored row of an unrelated package whose body declares overrides is removed as before (#32552): ${mergesOverlay(type) ? 'removed, the #6960 repair' : 'refused NOT_OVERRIDABLE'}`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        await storeRow(engine, type, STR, { ...bodyOf(type, X, 'str'), overrides: { package: CRM, basedOn: '1.0.0' } });
        const err = await settle(protocol.deleteMetaItem({ type, name: X, packageId: STR }));
        expect(envelope(err)).toEqual(mergesOverlay(type) ? null : ['NOT_OVERRIDABLE', 403]);
        expect(stored(engine).map((r) => r.package_id)).toEqual(mergesOverlay(type) ? [] : [STR]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      // A package-less ROW of X is no package's own item: its removal naming
      // no package is judged by name, as on `main`.
      it(`${order} · ${type}: CONTROL — a stored package-less row of X is removed as before: ${mergesOverlay(type) ? 'removed, the #6960 repair' : 'refused NOT_OVERRIDABLE'}`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        await storeRow(engine, type, null, bodyOf(type, X, 'env'));
        const err = await settle(protocol.deleteMetaItem({ type, name: X }));
        expect(envelope(err)).toEqual(mergesOverlay(type) ? null : ['NOT_OVERRIDABLE', 403]);
        expect(stored(engine).map((r) => r.caption)).toEqual(mergesOverlay(type) ? [] : ['env']);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);
    }
  }
});

/**
 * [#32552] The stranger of the objectql pins (`protocol-flow-custom-override.test.ts`),
 * here with a namespace of its own: it depends on both holders of a flow name,
 * and its stored row declares an override of one of them. It is no holder's
 * pair, so removing its row keeps the sealed removal, whichever holder
 * registered first. On the write PR's first cut, which judged the delete by
 * its address alone and asked no dependency, this removal went through.
 */
describe('[#34402] CONTROL: a dependent stranger\'s overriding row of a name two namespaces ship keeps its refusal (#32552)', () => {
  for (const order of ORDERS) {
    it(`${order}: removing it naming the stranger is refused NOT_OVERRIDABLE, the row stays`, async () => {
      const { engine, registry, protocol } = composition('flow', order, [CRM, FIN]);
      registry.installPackage({ id: 'com.qa.stranger', name: 'stranger', version: '1.0.0', type: 'app', namespace: 'stranger', dependencies: { [CRM]: '*', [FIN]: '*' } } as never, 'authored');
      await storeRow(engine, 'flow', 'com.qa.stranger', { ...bodyOf('flow', X, 'stranger'), overrides: { package: CRM, basedOn: '1.0.0' } });
      expect(envelope(await settle(protocol.deleteMetaItem({ type: 'flow', name: X, packageId: 'com.qa.stranger' })))).toEqual(['NOT_OVERRIDABLE', 403]);
      expect(stored(engine).map((r) => r.package_id)).toEqual(['com.qa.stranger']);
    }, 30_000);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Code-only types: no own item, judged by name as before
// ─────────────────────────────────────────────────────────────────────────────

describe('[#34402] CONTROL: a code-only type has no own item, so hr\'s write of X is sealed as before', () => {
  for (const order of ORDERS) {
    it.each(CODE_ONLY_TYPES.map((type) => [type]))(`${order} · %s: hr's save of X answers NOT_OVERRIDABLE, nothing written`, async (type) => {
      const { engine, protocol } = composition(type, order);
      for (const mode of ['active', 'draft'] as const) {
        const err = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, ...(mode === 'draft' ? { mode } : {}) }));
        expect(envelope(err), mode).toEqual(['NOT_OVERRIDABLE', 403]);
      }
      expect(metaRows(engine)).toEqual([]);
    }, 30_000);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The judges behind the save: one verdict per write at every one of them
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The store intent is judged again at the restore, at the undo of a refused
 * batch publish and at the delete's receipt. Each is measured on two types of
 * two families: `flow` (a bare-name type) and `page` (a package-scoped type the
 * bare-name rule does not cover).
 */
describe('[#34402] restoring, undoing and deleting a package\'s own X beside another namespace\'s shipped X', () => {
  for (const order of ORDERS) {
    for (const type of ['flow', 'page'] as const) {
      /** hr's own X saved at v1, then edited to v2. */
      async function savedTwice(shippers?: readonly string[]) {
        const c = composition(type, order, shippers);
        for (const caption of ['hr v1', 'hr v2']) {
          expect(await settle(c.protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, caption), packageId: HR }))).toBeNull();
        }
        expect(stored(c.engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr v2' }]);
        return c;
      }

      it(`${order} · ${type}: rolling back hr's own X to v1 restores v1 (FROM NOT_OVERRIDABLE)`, async () => {
        const { engine, registry, protocol } = await savedTwice();
        // Two packages hold X, so the rollback names hr; named bare it is refused naming both (#42948).
        expect(await settle(protocol.rollbackMetaItem({ type, name: X, toVersion: 1, packageId: HR }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr v1' }]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      it(`${order} · ${type}: CONTROL — a rollback of X stored for crm itself keeps the override intent and is sealed as before`, async () => {
        const { engine, protocol } = await savedTwice();
        // Rows stored for crm, as a row stored before the seal would be bound.
        for (const [key, row] of engine.rows) if (row.__table === 'sys_metadata') engine.rows.set(key, { ...row, package_id: CRM });
        for (const h of engine.historyRows) h.package_id = CRM;
        const err = await settle(protocol.rollbackMetaItem({ type, name: X, toVersion: 1, packageId: CRM }));
        expect(envelope(err)).toEqual(['NOT_OVERRIDABLE', 403]);
        expect(stored(engine).map((r) => r.caption)).toEqual(['hr v2']);
      }, 30_000);

      it(`${order} · ${type}: deleting hr's own X removes it and says so, never "reset to artifact default" (FROM the reset receipt)`, async () => {
        const { engine, registry, protocol } = await savedTwice();
        const res = await protocol.deleteMetaItem({ type, name: X, packageId: HR });
        expect(res.success).toBe(true);
        expect(res.message).not.toContain('artifact default');
        expect(res.message).toContain('it no longer exists');
        expect(metaRows(engine)).toEqual([]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      // [#32396] On a runtime that cannot roll back, a refused package publish undoes
      // each promotion it made by hand, judging each write as the promotion did.
      it(`${order} · ${type}: a refused batch publish on a runtime that cannot roll back undoes hr's own X and puts its draft back (FROM left live)`, async () => {
        const { engine, protocol } = composition(type, order);
        Object.assign(engine, {
          getDefaultDriverName: () => 'remote',
          getDriverByName: () => ({ supports: { transactionsUnsupported: true } }),
        });
        const LATER = 'qa_zz_refused_later';
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, mode: 'draft' }))).toBeNull();
        expect(await settle(protocol.saveMetaItem({ type, name: LATER, item: bodyOf(type, LATER, 'later'), packageId: HR, mode: 'draft' }))).toBeNull();
        const real = protocol.promoteDraftForPublish.bind(protocol);
        const promoted: string[] = [];
        protocol.promoteDraftForPublish = async (req) => {
          if (!req.judgeOnly) {
            if (req.name === LATER) throw Object.assign(new Error('conflict'), { code: 'METADATA_CONFLICT', status: 409 });
            promoted.push(req.name);
          }
          return real(req);
        };
        const res = await protocol.publishPackageDrafts({ packageId: HR });
        expect(promoted, 'hr\'s X is promoted before the refused write').toEqual([X]);
        expect(res.outcome).toBe('refused');
        expect(res.failed.find((f) => f.name === X)?.code, 'undone, not reported live').toBe('BATCH_ABORTED');
        expect(stored(engine).filter((r) => r.state === 'active')).toEqual([]);
        expect(stored(engine).map((r) => `${String(r.name)}:${String(r.state)}`).sort()).toEqual([`${X}:draft`, `${LATER}:draft`]);
      }, 30_000);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Uninstall: the package's own row goes with it (#41308, against #41295)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [#34402, #41308] `deletePackage` removes each of the package's rows through
 * the delete door. hr's own X of a type with no overlay channel was refused
 * there `NOT_OVERRIDABLE` while crm shipped X, so the uninstall answered
 * `PACKAGE_DELETE_PARTIAL` and left hr's row stored with no package (measured
 * through `DELETE /api/v1/packages/:id` by #41308). The removal seal now asks
 * the own-item verdict, so the uninstall removes it; crm's X is unchanged.
 * After #41295 the registry step takes hr's overlay slots, so the next read
 * of X serves crm's item alone.
 */
describe('[#34402, #41308] uninstalling a package removes its own X beside another namespace\'s shipped X', () => {
  const OTHER = 'qa_hr_only_y';
  for (const order of ORDERS) {
    for (const type of OWN_ITEM_TYPES) {
      it(`${order} · ${type}: the uninstall removes hr's X and its other row, no item fails, crm's X unchanged (FROM X failed NOT_OVERRIDABLE where the type has no overlay channel)`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        for (const name of [X, OTHER]) {
          expect(await settle(protocol.saveMetaItem({ type, name, item: bodyOf(type, name, 'hr'), packageId: HR })), name).toBeNull();
        }
        const res = await protocol.deletePackage({ packageId: HR });
        expect((res.failed ?? []).map((f) => `${String(f.name)}:${String(f.code)}`)).toEqual([]);
        expect(stored(engine).filter((r) => r.package_id === HR)).toEqual([]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The item's own lock, and the shipper's, at the own item's doors (seat M1, N3)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [ADR-0010, #34402 seat M1] The removal door lets a delete of hr's own X
 * through, so the `_lock` gate behind it judges that delete at hr's address,
 * as it judges every allowed removal. On the review head the gate was asked
 * only when the NAME-WIDE seal let the delete through, so hr's own X stored
 * with `_lock: 'no-delete'` was removed on a type with no overlay channel
 * while its face said not deletable. [N3] A lock crm ships on its X binds
 * hr's own X as well (measured, pinned below): the lock resolution reads
 * every shipper's layer.
 */
describe('[#34402] the item\'s own lock binds its delete beside another namespace\'s shipped X, and so does the shipper\'s', () => {
  for (const order of ORDERS) {
    for (const type of OWN_ITEM_TYPES) {
      it(`${order} · ${type}: hr's own X stored with _lock no-delete: a delete addressed to hr answers ITEM_LOCKED, the row stays, the face says not deletable`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        await storeRow(engine, type, HR, { ...bodyOf(type, X, 'hr'), _lock: 'no-delete' });
        expect((await faceAt(protocol, type, HR))[1], 'the face at hr\'s address').toBe(false);
        expect(envelope(await settle(protocol.deleteMetaItem({ type, name: X, packageId: HR })))).toEqual(['ITEM_LOCKED', 403]);
        expect(stored(engine).map((r) => `${String(r.package_id)}:${String(r.caption)}`)).toEqual([`${HR}:hr`]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      // [N3] Measured: the item-lock resolution reads every shipper's
      // artifact layer from hr's address, so a lock crm ships on its X binds
      // hr's own X at every door, and the face agrees. Fail-closed: on `main`
      // each of these writes was refused NOT_OVERRIDABLE.
      it(`${order} · ${type}: crm's X shipped with _lock full binds hr's own X too: save, edit and delete answer ITEM_LOCKED, the face says neither editable nor deletable`, async () => {
        const { engine, registry, protocol } = composition(type, order, [CRM], { _lock: 'full', _lockReason: 'crm keeps it' });
        const save = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }));
        expect(envelope(save)).toEqual(['ITEM_LOCKED', 403]);
        expect((save as { lockReason?: string }).lockReason).toBe('crm keeps it');
        expect(metaRows(engine)).toEqual([]);
        await storeRow(engine, type, HR, bodyOf(type, X, 'hr-row'));
        expect(await faceAt(protocol, type, HR)).toEqual([false, false]);
        expect(envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr v2'), packageId: HR })))).toEqual(['ITEM_LOCKED', 403]);
        expect(envelope(await settle(protocol.deleteMetaItem({ type, name: X, packageId: HR })))).toEqual(['ITEM_LOCKED', 403]);
        expect(stored(engine).map((r) => r.caption)).toEqual(['hr-row']);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      // [N1] The face is read at an address that holds the item: before hr
      // holds X, a read at hr's address is refused, never crm's X with a face.
      it(`${order} · ${type}: a read at hr's address before hr holds X is refused as not held by hr, never crm's X with a face`, async () => {
        const { protocol } = composition(type, order);
        const err = await protocol.getMetaItem({ type, name: X, packageId: HR }).then(() => null, (e: unknown) => e);
        expect((err as Error | null)?.name).toBe('PackageScopedNameRefusedError');
        expect((err as Error).message).toContain(`not held by package "${HR}"`);
      }, 30_000);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The face at an unrelated package's row that declares overrides (#41347)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [#41347, ADR-0150 D2, #32552] An unrelated package `str` stores a row of X
 * whose body declares `overrides` of crm. The delete door judges that ROW
 * (`isOwnPackageItemRow`): a customization, never str's own item, so the
 * removal keeps the sealed verdict (the #6960 repair where the overlay merges
 * at read). The face at str's address now reports that verdict.
 *
 * FROM (`main` 53fc00b6, measured): every own-item type read
 * `deletable: true` there, while the 8 types whose overlay does not merge at
 * read answered the delete `NOT_OVERRIDABLE` / 403 and kept the row. TO: the
 * face's `deletable` is the delete's verdict in every cell.
 *
 * `editable` stays `true` (ruling A, record 7845658580): a save at str's
 * address succeeds and replaces the leftover row with str's own same-named
 * item, a body that carries no `overrides` (measured below). A save of the
 * stored body, `overrides` included, is still refused by the override write
 * gate; the save door is unchanged.
 */
describe('[#41347] the face at an unrelated package\'s row declaring overrides reports the delete door\'s verdict on that row', () => {
  const strBody = (type: string, caption = 'str'): Row => ({ ...bodyOf(type, X, caption), overrides: { package: CRM, basedOn: '1.0.0' } });
  /** A composition holding str's overriding row of X. */
  const withStrRow = async (type: string, order: Order) => {
    const c = composition(type, order);
    await storeRow(c.engine, type, STR, strBody(type));
    return c;
  };
  for (const order of ORDERS) {
    for (const type of OWN_ITEM_TYPES) {
      const removable = mergesOverlay(type);
      it(`${order} · ${type}: the face at str's address says deletable ${removable}, the verdict its delete gets (${removable ? 'removed, the #6960 repair' : 'FROM true; refused NOT_OVERRIDABLE'})`, async () => {
        const { engine, registry, protocol } = await withStrRow(type, order);
        expect(await faceAt(protocol, type, STR), 'the by-name read at str\'s address').toEqual([true, removable]);
        const layered = await protocol.getMetaItemLayered({ type, name: X, packageId: STR });
        expect([layered.editable, layered.deletable], 'the layered read at str\'s address').toEqual([true, removable]);
        // CONTROL: the read naming no package answers the name-wide verdicts, unchanged.
        expect(await faceAt(protocol, type), 'the read naming no package').toEqual([false, removable]);
        const err = await settle(protocol.deleteMetaItem({ type, name: X, packageId: STR }));
        expect(envelope(err)).toEqual(removable ? null : ['NOT_OVERRIDABLE', 403]);
        expect(stored(engine).map((r) => r.package_id)).toEqual(removable ? [] : [STR]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      if (removable) continue;
      it(`${order} · ${type}: at str's address a save of a body without overrides lands as str's own item, a save of the stored body is refused (editable true, ruling A)`, async () => {
        const plain = await withStrRow(type, order);
        expect(await settle(plain.protocol.saveMetaItem({ type, name: X, packageId: STR, item: bodyOf(type, X, 'str v2') }))).toBeNull();
        expect(stored(plain.engine).map((r) => `${String(r.package_id)}:${String(r.caption)}`)).toEqual([`${STR}:str v2`]);
        const declared = await withStrRow(type, order);
        expect(envelope(await settle(declared.protocol.saveMetaItem({ type, name: X, packageId: STR, item: strBody(type, 'str v3') })))).toEqual(['NOT_OVERRIDABLE', 403]);
        expect(stored(declared.engine).map((r) => `${String(r.package_id)}:${String(r.caption)}`)).toEqual([`${STR}:str`]);
      }, 30_000);
    }
  }

  // CONTROL (#34402 ruling A): hr's own row of X, no `overrides`, keeps the address's verdicts.
  for (const order of ORDERS) {
    it.each(OWN_ITEM_TYPES.map((type) => [type]))(`${order} · %s: CONTROL — hr's own stored row of X reads editable and deletable at hr's address, and its delete lands`, async (type) => {
      const { engine, registry, protocol } = composition(type, order);
      await storeRow(engine, type, HR, bodyOf(type, X, 'hr'));
      expect(await faceAt(protocol, type, HR)).toEqual([true, true]);
      expect(await settle(protocol.deleteMetaItem({ type, name: X, packageId: HR }))).toBeNull();
      expect(metaRows(engine)).toEqual([]);
      expect(crmShipped(registry, type)).toBe('Shipped by crm');
    }, 30_000);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Reverting the commit that created the own item (seat S1)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [#34402 seat S1, #6620] A package commit that created hr's own X can now
 * exist (its publish lands), so its revert removes it: the removal limb
 * judges the row it removes with the own-item verdict, as the delete door
 * does. On the review head the limb asked the name alone, stated the override
 * intent, and the store refused the removal into `failed[]`.
 */
describe('[#34402] reverting the commit that created a package\'s own X beside another namespace\'s shipped X', () => {
  for (const order of ORDERS) {
    for (const type of OWN_ITEM_TYPES) {
      it(`${order} · ${type}: the revert removes hr's X, nothing fails, crm's X unchanged`, async () => {
        const { engine, registry, protocol } = composition(type, order);
        expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, mode: 'draft' }))).toBeNull();
        const commit = await protocol.publishPackageDrafts({ packageId: HR }) as { outcome: string; commitId?: string };
        expect(commit.commitId, commit.outcome).toBeDefined();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
        const reverted = await protocol.revertCommit({ commitId: commit.commitId!, packageId: HR });
        expect(reverted.failed).toEqual([]);
        expect(reverted.reverted).toEqual([{ type, name: X, action: 'removed' }]);
        expect(stored(engine).filter((r) => r.state === 'active')).toEqual([]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The platform's agents keep one holder (seat note (c) on #41212)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [ADR-0063 §1/§2, ADR-0164 D1, ADR-0150 D3 Exceptions] The platform's own
 * agents are requested by name with no package, so their names keep one
 * holder (`PLATFORM_REQUESTED_READ_NAMES_BY_TYPE.agent`, the table only
 * `packageHoldersMeet` reads; objectql's install gate and the resolver do
 * not, `registry-platform-agent-names.test.ts`). FROM (that entry ablated, measured): once a
 * package's stored row of `ask` existed it was that package's own item, a
 * second holder, and the read naming no package refused `409` naming both.
 * TO: the row meets the platform's holder, is declined as an overlay of the
 * platform agent, and the bare read serves the platform's agent.
 */
describe('[#34402] the platform agents\' names keep one holder beside a stored row of the name', () => {
  const PLATFORM = 'com.qa.platform_ai';
  it('the restated roster is the platform agents\' roster', () => {
    expect([...(PLATFORM_REQUESTED_READ_NAMES_BY_TYPE.agent ?? [])].sort()).toEqual([...PLATFORM_AGENT_NAMES].sort());
  });
  for (const name of [...PLATFORM_AGENT_NAMES].sort()) {
    it(`${name}: a bare read of the platform agent with no caller package serves it after hr's stored row of ${name} exists (FROM 409 naming both)`, async () => {
      const registry = new SchemaRegistry();
      registry.logLevel = 'silent';
      registry.installPackage({ id: PLATFORM, name: PLATFORM, version: '1.0.0', type: 'app', namespace: 'osai' } as never, 'authored');
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'authored');
      registry.registerItem('agent' as never, bodyOf('agent', name, 'PLATFORM-AGENT') as never, 'name' as never, PLATFORM);
      const engine = makeFakeEngine(registry);
      await storeRow(engine, 'agent', HR, bodyOf('agent', name, 'HR-ROW'));
      const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), ENV) as unknown as Proto;
      await protocol.loadMetaFromDb();
      const bare = await protocol.getMetaItem({ type: 'agent', name });
      expect(captionOf(bare?.item as Row | undefined)).toBe('PLATFORM-AGENT');
      expect([...registry.packageScopedHoldersOf('agent', name)]).toEqual([PLATFORM]);
      // hr's write of the name reaches the platform's agent: sealed, as before.
      expect(envelope(await settle(protocol.saveMetaItem({ type: 'agent', name, item: bodyOf('agent', name, 'hr'), packageId: HR })))).toEqual(['NOT_OVERRIDABLE', 403]);
    }, 30_000);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The package-less action heal reads the owner-key slots of the name (N7)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [#34402 R2, seat L2 7706620929 N7] A package-less action row the reads
 * decline (crm ships the name) heals only its own package-less copy, which can
 * stand on another owner key's slot. The heal now reads the name's owner-key
 * slots (`packagelessActionsAsideOf`) in place of every action. A package-less
 * action CODE registered on another object is no copy of the row: it stays,
 * and the boot load and the next list read answer what a restart answers.
 */
describe('[#34402] a declined package-less action row beside a code-registered package-less action of the name', () => {
  for (const order of ORDERS) {
    it(`${order}: code's action stays on its owner key, and the live registry answers what a restart answers`, async () => {
      const boot = async (from?: ReturnType<typeof makeFakeEngine>) => {
        const { engine, registry, protocol } = composition('action', order);
        registry.registerItem('action' as never, { ...bodyOf('action', X, 'CODE-ON-USER'), objectName: 'sys_user' } as never, 'name' as never);
        if (from) for (const [key, row] of from.rows) engine.rows.set(key, { ...row });
        else await storeRow(engine, 'action', null, bodyOf('action', X, 'ENV-ROW'));
        await protocol.loadMetaFromDb();
        await (protocol as unknown as { getMetaItems(req: Row): Promise<unknown> }).getMetaItems({ type: 'action' });
        const aside = registry.packagelessActionsAsideOf(X).map((item) => captionOf(item as Row)).sort();
        const bare = captionOf(registry.getItem('action' as never, X) as Row | undefined);
        return { engine, answer: { aside, bare, crm: crmShipped(registry, 'action') } };
      };
      const live = await boot();
      expect([live.answer.bare, ...live.answer.aside]).toContain('CODE-ON-USER');
      expect(live.answer.crm).toBe('Shipped by crm');
      expect(live.answer).toEqual((await boot(live.engine)).answer);
    }, 30_000);
  }
});
