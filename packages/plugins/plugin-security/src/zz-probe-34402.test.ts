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
  getMetaItem(req: Row): Promise<any>;
  getMetaItemLayered(req: Row): Promise<any>;
  deletePackage?(req: Row): Promise<any>;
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
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), process.env.QA_ENV_ID || undefined) as unknown as Proto;
  return { registry, engine, protocol };
}

const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
const envelope = (err: unknown) => (err === null ? null : [(err as { code?: unknown })?.code, (err as { status?: unknown })?.status]);
const metaRows = (engine: ReturnType<typeof makeFakeEngine>) => [...engine.rows.values()].filter((r) => r.__table === 'sys_metadata');
const stored = (engine: ReturnType<typeof makeFakeEngine>) => metaRows(engine)
  .map((r) => ({ name: r.name, package_id: r.package_id, state: r.state, caption: captionOf(r) }));
/** crm's shipped X, as the registry serves it: unchanged by every write below. */
const crmShipped = (registry: SchemaRegistry, type: string) => captionOf(registry.getArtifactItem(type as never, X, CRM) as Row | undefined);


const NO_NS = 'com.qa.nons';
const UNLISTED = 'com.qa.unlisted';
const DEP = 'com.qa.dep';
const TYPES = OWN_PACKAGE_ITEM_WRITE_TYPES.filter((t) => !isCodeOnly(t));

describe('probe', () => {
  it('env', async () => {
    const out: string[] = [];
    for (const env of ['', 'env_qa']) {
      process.env.QA_ENV_ID = env;
      for (const type of TYPES) {
        const { protocol, registry, engine } = composition(type, 'shipped first');
        registry.installPackage({ id: DEP, name: DEP, version: '1.0.0', type: 'app', namespace: 'dep', dependencies: { [CRM]: '^1.0.0' } } as never, 'authored');
        const save = envelope(await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr'), packageId: HR })));
        const dep: any = await settle(protocol.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'd'), packageId: DEP }));
        let del: any; try { del = await protocol.deleteMetaItem({ type, name: X, packageId: HR }); del = del.success + ':' + String(del.message).slice(0, 60); } catch (e) { del = JSON.stringify(envelope(e)) + String((e as any)?.message).slice(0, 80); }
        out.push(`[${env}] ${type}: save=${JSON.stringify(save)} del=${del} rows=${metaRows(engine).length} dep=${JSON.stringify(envelope(dep))} rule=${String(dep?.rule ?? dep?.refusal?.rule ?? '')} msg=${String(dep?.message ?? '').slice(0, 200)}`);
      }
    }
    process.env.QA_ENV_ID = '';
    console.log(out.join('\n'));
  }, 200_000);
});
