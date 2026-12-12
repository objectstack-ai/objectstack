// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D1/D2, ADR-0131 D6, #34402] The managed seal judges a package's
 * write of its OWN item of a sealed package-scoped type by `(package, name)`.
 *
 * Package `crm` (namespace `crm`) ships an item X of type T. Package `hr`, of
 * another namespace, then writes its own X of type T through the metadata
 * door. Install already lets both namespaces ship X; the write overrides
 * nothing crm ships.
 *
 * FROM: every such write was refused `NOT_OVERRIDABLE` / 403 ("provided by a
 * managed package and is sealed"): the seal, the code-only gate and the store
 * intent judged the name alone. Only `permission` was judged by package
 * (#34226). TO: the save, the draft save and the draft's publish land as hr's
 * own X, and crm's X is unchanged. A code-only type (no runtime create)
 * answers hr's own X exactly as it answers a name no package ships.
 *
 * Every write that does override crm's X stays sealed as before: one naming
 * no package, one addressed to crm, one addressed to crm's customization pair
 * (whose namespace differs from crm's), and one addressed to a co-owner of
 * crm's namespace (ADR-0150 D2: co-owners keep a name unique).
 *
 * The composition is the real protocol and the real `SchemaRegistry`, both
 * read from source (`vitest.config.ts`), over this file's fake engine. Each
 * case runs in both registration orders: crm's X registered before hr
 * installs, and after. The permission-set half, with its lock gate, is
 * `packaged-permission-set-lock-gate.test.ts`.
 */

import { afterEach, describe, it, expect } from 'vitest';
// The producer's OWN write-verb dispatch decisions, so this fake engine cannot
// accept a call ObjectQL refuses (`check:engine-double-contract`).
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
  PACKAGE_SCOPED_TYPES,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from '@objectstack/objectql';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed } from '@objectstack/spec/kernel';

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
const NS: Record<string, string> = { [CRM]: 'crm', [HR]: 'hr', [FIN]: 'fin', [CRM_TWO]: 'crm', [CRM_PAIR]: 'crmx' };
const X = 'qa_shared_x';
/** A name no package ships: what hr's write of X answers on a code-only type. */
const Y = 'qa_unshipped_y';

type Order = 'shipped first' | 'shipped last';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];

const REGISTRY_ENTRY = (type: string) => (DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean; allowRuntimeCreate?: boolean }>)
  .find((entry) => entry.type === type);
/** No runtime create and no overlay channel: a new item of the type is refused `NOT_CREATABLE`. */
const isCodeOnly = (type: string) => REGISTRY_ENTRY(type)?.allowRuntimeCreate === false;

/**
 * The types this file judges, DERIVED as the protocol derives them
 * (`OWN_PACKAGE_ITEM_WRITE_TYPES`, `protocol-own-package-item-write.ts`): every
 * package-scoped type the registry does not open to an environment overlay.
 * A type that joins the package-scoped list, or is sealed later, is judged
 * here with no edit, and a type whose own write does not land reddens its row.
 */
const OVERLAY_TYPES = new Set((DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean }>)
  .filter((entry) => entry.allowEnvironmentOverlay === true).map((entry) => entry.type));
const OWN_PACKAGE_ITEM_WRITE_TYPES: readonly string[] = PACKAGE_SCOPED_TYPES.filter((type) => !OVERLAY_TYPES.has(type));

/** A spec-valid body per type, over the create seed where the type has one. */
const BODY: Record<string, Row> = {
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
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
  packagedBaseRefusal(req: Row): Error | null;
  rollbackMetaItem(req: Row): Promise<unknown>;
  deleteMetaItem(req: Row): Promise<{ success: boolean; reset?: boolean; message?: string }>;
  promoteDraftForPublish(req: { name: string; judgeOnly?: boolean }): Promise<unknown>;
  publishPackageDrafts(req: { packageId: string }): Promise<{ outcome: string; failed: Array<{ name: string; code?: string }> }>;
};

/** The composition: `shippers` ship X of `type`, every package of {@link NS} installed, in `order`. */
function composition(type: string, order: Order, shippers: readonly string[] = [CRM]) {
  const registry = new SchemaRegistry();
  registry.logLevel = 'silent';
  const install = (id: string) => registry.installPackage(
    { id, name: id, version: '1.0.0', type: 'app', namespace: NS[id], ...(id === CRM_TWO ? { dependencies: { [CRM]: '^1.0.0' } } : {}) } as never,
    'authored',
  );
  const ship = () => {
    for (const id of shippers) registry.registerItem(type as never, bodyOf(type, X, `Shipped by ${NS[id]}`) as never, 'name' as never, id);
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
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined) as unknown as Proto;
  return { registry, engine, protocol };
}

const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
const envelope = (err: unknown) => (err === null ? null : [(err as { code?: unknown })?.code, (err as { status?: unknown })?.status]);
const metaRows = (engine: ReturnType<typeof makeFakeEngine>) => [...engine.rows.values()].filter((r) => r.__table === 'sys_metadata');
const stored = (engine: ReturnType<typeof makeFakeEngine>) => metaRows(engine)
  .map((r) => ({ name: r.name, package_id: r.package_id, state: r.state, caption: captionOf(r) }));
/** crm's shipped X, as the registry serves it: unchanged by every write below. */
const crmShipped = (registry: SchemaRegistry, type: string) => captionOf(registry.getArtifactItem(type as never, X, CRM) as Row | undefined);

afterEach(() => {
  delete process.env.OS_METADATA_WRITABLE;
  resetEnvWritableMetadataTypes();
  (ObjectStackProtocolImplementation as unknown as { resetEnvWritableCache(): void }).resetEnvWritableCache();
});

// ─────────────────────────────────────────────────────────────────────────────
// The enumeration: derived, so a type sealed later is judged without a code edit
// ─────────────────────────────────────────────────────────────────────────────

describe('[#34402] the types a package\'s own write is judged for', () => {
  it('are every package-scoped type the registry does not open to an overlay, the registry-less sealed types included', () => {
    // The three overlay types are never sealed, so never judged here.
    for (const type of ['dashboard', 'report', 'email_template']) {
      expect(PACKAGE_SCOPED_TYPES).toContain(type);
      expect(OWN_PACKAGE_ITEM_WRITE_TYPES).not.toContain(type);
    }
    // Sealed types with no static registry row are judged too: the seal reads them as sealed.
    for (const type of ['webhook', 'connector', 'analytics_cube']) {
      expect(REGISTRY_ENTRY(type)).toBeUndefined();
      expect(OWN_PACKAGE_ITEM_WRITE_TYPES).toContain(type);
    }
  });

  it.each(OWN_PACKAGE_ITEM_WRITE_TYPES.map((type) => [type]))('%s is sealed: a save of crm\'s X naming no package is refused by the seal', (type) => {
    const { protocol } = composition(type, 'shipped first');
    expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'save' }))).toEqual(['NOT_OVERRIDABLE', 403]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Per type: hr's own X lands; every override of crm's X stays sealed
// ─────────────────────────────────────────────────────────────────────────────

describe('[#34402] a package saves its own item X of a sealed package-scoped type beside another namespace\'s shipped X', () => {
  for (const order of ORDERS) {
    for (const type of OWN_PACKAGE_ITEM_WRITE_TYPES) {
      if (isCodeOnly(type)) {
        it(`${order} · ${type} (code-only): hr's own X answers as a name no package ships, NOT_CREATABLE (FROM NOT_OVERRIDABLE)`, async () => {
          const { engine, protocol } = composition(type, order);
          const unshipped = envelope(await settle(protocol.saveMetaItem({ type, name: Y, item: bodyOf(type, Y, 'hr'), packageId: HR })));
          expect(unshipped).toEqual(['NOT_CREATABLE', 403]);
          expect(envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR })))).toEqual(unshipped);
          expect(envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, mode: 'draft' })))).toEqual(unshipped);
          expect(metaRows(engine)).toEqual([]);
        }, 30_000);

        it(`${order} · ${type} (code-only): with the operator hatch open for the type, hr's own X still answers as a name no package ships, and crm's X stays sealed`, async () => {
          process.env.OS_METADATA_WRITABLE = type;
          resetEnvWritableMetadataTypes();
          (ObjectStackProtocolImplementation as unknown as { resetEnvWritableCache(): void }).resetEnvWritableCache();
          const { engine, registry, protocol } = composition(type, order);
          const unshipped = envelope(await settle(protocol.saveMetaItem({ type, name: Y, item: bodyOf(type, Y, 'hr'), packageId: HR })));
          expect(unshipped, 'the hatch opens the type: NOT_CREATABLE is no longer the answer').not.toEqual(['NOT_CREATABLE', 403]);
          expect(envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR })))).toEqual(unshipped);
          expect(stored(engine).filter((r) => r.name === X).map((r) => r.package_id)).toEqual(unshipped === null ? [HR] : []);
          expect(crmShipped(registry, type)).toBe('Shipped by crm');
          // The hatch opens no managed item: crm's X stays sealed.
          expect(envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'x'), packageId: CRM })))).toEqual(['NOT_OVERRIDABLE', 403]);
        }, 30_000);
      } else {
        it(`${order} · ${type}: hr's own X saves and lands at hr's address, crm's X unchanged (FROM NOT_OVERRIDABLE)`, async () => {
          const { engine, registry, protocol } = composition(type, order);
          expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }))).toBeNull();
          expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
          expect(crmShipped(registry, type)).toBe('Shipped by crm');
          // crm's X is still sealed after hr's lands.
          expect(envelope(protocol.packagedBaseRefusal({ type, name: X, operation: 'save', packageId: CRM }))).toEqual(['NOT_OVERRIDABLE', 403]);
        }, 30_000);

        it(`${order} · ${type}: hr's own X saved as a draft, then published, lands active at hr's address (FROM NOT_OVERRIDABLE)`, async () => {
          const { engine, registry, protocol } = composition(type, order);
          expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR, mode: 'draft' }))).toBeNull();
          expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'draft', caption: 'hr' }]);
          expect(await settle(protocol.publishMetaItem({ type, name: X, packageId: HR }))).toBeNull();
          expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
          expect(crmShipped(registry, type)).toBe('Shipped by crm');
        }, 30_000);

        it(`${order} · ${type}: with crm AND fin shipping X, hr's own X still lands: every shipper is judged`, async () => {
          const { engine, protocol } = composition(type, order, [CRM, FIN]);
          expect(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR }))).toBeNull();
          expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr' }]);
        }, 30_000);
      }

      it.each([
        ['naming no package', undefined, [CRM]],
        ['addressed to crm', CRM, [CRM]],
        ['addressed to crm\'s customization pair (another namespace)', CRM_PAIR, [CRM]],
        ['addressed to a co-owner of crm\'s namespace', CRM_TWO, [CRM]],
        ['addressed to a co-owner of crm\'s namespace, fin also shipping X', CRM_TWO, [FIN, CRM]],
      ] as const)(`${order} · ${type}: CONTROL — a save of X %s overrides a shipped X and is sealed as before, nothing written`, async (_how, packageId, shippers) => {
        const { engine, protocol } = composition(type, order, shippers);
        for (const mode of ['active', 'draft'] as const) {
          const err = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'x'), ...(packageId ? { packageId } : {}), ...(mode === 'draft' ? { mode } : {}) }));
          expect(envelope(err), mode).toEqual(['NOT_OVERRIDABLE', 403]);
        }
        expect(metaRows(engine)).toEqual([]);
      }, 30_000);
    }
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
        // A `page` is not stored per package: its history is the name's alone, so the rollback names none.
        expect(await settle(protocol.rollbackMetaItem({ type, name: X, toVersion: 1, ...(type === 'flow' ? { packageId: HR } : {}) }))).toBeNull();
        expect(stored(engine)).toEqual([{ name: X, package_id: HR, state: 'active', caption: 'hr v1' }]);
        expect(crmShipped(registry, type)).toBe('Shipped by crm');
      }, 30_000);

      it(`${order} · ${type}: CONTROL — a rollback of X stored for crm itself keeps the override intent and is sealed as before`, async () => {
        const { engine, protocol } = await savedTwice();
        // Rows stored for crm, as a row stored before the seal would be bound.
        for (const [key, row] of engine.rows) if (row.__table === 'sys_metadata') engine.rows.set(key, { ...row, package_id: CRM });
        for (const h of engine.historyRows) h.package_id = CRM;
        const err = await settle(protocol.rollbackMetaItem({ type, name: X, toVersion: 1, ...(type === 'flow' ? { packageId: CRM } : {}) }));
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
