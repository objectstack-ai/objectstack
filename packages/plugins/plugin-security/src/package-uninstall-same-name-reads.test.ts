// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41195, ruling 7666203447 option A on #34402, ADR-0150 D4] Two packages
 * hold an item of one name: crm ships X, hr stores its own row of X. When hr
 * is uninstalled, the running process answers every read of X from crm's
 * item at once, with no restart: hr's row leaves the registry with hr
 * (`unregisterItemsByPackage` takes hr's package overlay slot). Before, the
 * slot stayed, so the read naming no package and crm's address could still
 * answer hr's row, and the read naming no package refused naming hr, until
 * a restart re-hydrated the store.
 *
 * Lives here, beside `package-own-item-reads.test.ts` (whose fixture it
 * repeats), because it needs a real `SchemaRegistry` (objectql) under the
 * protocol (metadata-protocol), which neither package depends on together.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
// The producer's OWN write-verb dispatch decisions, so this fake engine cannot
// accept a call ObjectQL refuses (`check:engine-double-contract`).
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
  PACKAGE_SCOPED_TYPES,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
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
const NS: Record<string, string> = { [CRM]: 'crm', [HR]: 'hr' };
const X = 'qa_shared_x';

const REGISTRY_ENTRY = (type: string) => (DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean; allowRuntimeCreate?: boolean }>)
  .find((entry) => entry.type === type);
/** No runtime create and no overlay channel: a new item of the type is refused `NOT_CREATABLE`. */
const isCodeOnly = (type: string) => REGISTRY_ENTRY(type)?.allowRuntimeCreate === false;

/**
 * The types this file judges, DERIVED as the protocol derives them
 * (`OWN_PACKAGE_ITEM_TYPES`, `protocol-own-package-item.ts`): every
 * package-scoped type the registry does not open to an environment overlay,
 * less the code-only types (no runtime create: no row of theirs is stored
 * through a door). A type that joins the package-scoped list is judged here
 * with no edit.
 */
const OVERLAY_TYPES = new Set((DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean }>)
  .filter((entry) => entry.allowEnvironmentOverlay === true).map((entry) => entry.type));
const READ_TYPES: readonly string[] = PACKAGE_SCOPED_TYPES.filter((type) => !OVERLAY_TYPES.has(type) && !isCodeOnly(type));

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
  agent: { instructions: 'do it', skills: [] },
};
const bodyOf = (type: string, name: string, caption: string): Row => {
  const body: Row = { ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(BODY[type] ?? {}), name };
  // A cube's caption key is `title`; every other type here takes `label`.
  if (type === 'analytics_cube') body.title = caption;
  else body.label = caption;
  return body;
};


/** Did a read answer, or refuse? `HR-OWN` / `CRM-SHIPPED` / `CONTROL` by caption; `null` for no item; the refusal's code otherwise. */
type Answer = string;
const CAPTIONS = /HR-OWN|CRM-SHIPPED|CONTROL/g;
const answerOf = (v: unknown): Answer => {
  const hits = [...new Set(JSON.stringify(v ?? null).match(CAPTIONS) ?? [])].sort();
  return hits.length > 0 ? hits.join('+') : 'null';
};
const refusalOf = (e: unknown): Answer => {
  const x = e as { code?: unknown; status?: unknown; refusal?: { candidates?: Array<{ packageId?: string }> } };
  const named = (x?.refusal?.candidates ?? []).map((c) => c.packageId).sort().join(',');
  return `${String(x?.code)}/${String(x?.status)}${named ? ` [${named}]` : ''}`;
};

type Protocol = {
  getMetaItem(req: Row): Promise<unknown>;
  getMetaItems(req: Row): Promise<{ items?: Row[] }>;
  getMetaItemLayered(req: Row): Promise<{ effective?: unknown; overlay?: unknown }>;
  getMetaItemForExecution(req: Row): Promise<unknown>;
  packagelessLayeredReadRefusal(req: Row): Promise<Error | undefined>;
  saveMetaItem(req: Row): Promise<unknown>;
  loadMetaFromDb(): Promise<unknown>;
};

/** Install `steps` in order: a package, crm's shipped X, hr's support items. */
function registryOf(type: string, steps: ReadonlyArray<'crm' | 'ship' | 'hr'>): SchemaRegistry {
  const registry = new SchemaRegistry();
  registry.logLevel = 'silent';
  const install = (id: string, deps?: Record<string, string>) => registry.installPackage(
    { id, name: id, version: '1.0.0', type: 'app', namespace: NS[id], ...(deps ? { dependencies: deps } : {}) } as never,
    'authored',
  );
  for (const step of steps) {
    if (step === 'crm') install(CRM);
    if (step === 'ship') registry.registerItem(type as never, bodyOf(type, X, 'CRM-SHIPPED') as never, 'name' as never, CRM);
    if (step === 'hr') {
      install(HR);
      // What hr's bodies refer to: an object of hr's (a knowledge source's root) and a flow of hr's (a tool's binding).
      registry.registerObject({ name: 'hr_kb', label: 'KB', fields: { title: { type: 'text', label: 'Title' } } } as never, HR, 'hr', 'own');
      registry.registerItem('flow' as never, bodyOf('flow', 'qa_probe_flow', 'Probe') as never, 'name' as never, HR);
    }
  }
  return registry;
}
const protocolOf = (engine: ReturnType<typeof makeFakeEngine>) =>
  new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined) as unknown as Protocol;

const read = async (protocol: Protocol, req: Row): Promise<Answer> => {
  try { return answerOf((await protocol.getMetaItem(req) as { item?: unknown } | null)?.item); } catch (error) { return refusalOf(error); }
};
const listed = async (protocol: Protocol, req: Row): Promise<Answer> => {
  try {
    const items = (await protocol.getMetaItems(req)).items ?? [];
    return items.filter((item) => item?.name === X).map((item) => `${answerOf(item)}@${String(item._packageId)}`).sort().join(' ') || 'null';
  } catch (error) { return refusalOf(error); }
};

/**
 * The types whose stored row the boot load lays into the registry's BARE slot
 * on `main` (not into hr's package overlay slot), so hr's uninstall does not
 * take it: the residue of this fix, left to #34402's next part, which lays
 * a package's own row into its own package's slot. Their reads are not
 * pinned here; that no slot of hr's is left is.
 */
const ROW_IN_BARE_SLOT = new Set(['flow', 'hook', 'analytics_cube']);

const NUL = '\u0000';
const keysOf = (registry: SchemaRegistry, type: string) =>
  [...((registry as unknown as { metadata: Map<string, Map<string, unknown>> }).metadata.get(type)?.keys() ?? [])];
/** The packages whose overlay slot (ADR-0150 D4) holds a stored row of `type`. */
const slotPackagesOf = (registry: SchemaRegistry, type: string) => keysOf(registry, type)
  .filter((key) => key.startsWith(NUL)).map((key) => key.split(NUL)[1]);
/** Every registry slot of X: crm's code item, the bare slot, any package overlay slot. */
const keysOfX = (registry: SchemaRegistry, type: string) => keysOf(registry, type).filter((key) => key.endsWith(X)).sort();

/** The reads of X that name no package, crm, or nothing in a list. */
async function readsOf(protocol: Protocol, type: string) {
  return {
    atCrm: await read(protocol, { type, name: X, packageId: CRM }),
    bare: await read(protocol, { type, name: X }),
    list: await listed(protocol, { type }),
  };
}

describe("an uninstalled package's own row of a shared name leaves the running registry with it (#41195)", () => {
  for (const type of READ_TYPES) {
    it(`${type}: after hr's uninstall every read of X answers crm's item, with no restart`, async () => {
      const registry = registryOf(type, ['crm', 'ship', 'hr']);
      const engine = makeFakeEngine(registry);
      await engine.insert('sys_metadata', {
        type, name: X, organization_id: null, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'HR-OWN')), state: 'active', version: 1,
      });
      const protocol = protocolOf(engine);
      await protocol.loadMetaFromDb();

      // The registry step every uninstall door runs (`deletePackage` runs it after its store delete).
      expect(registry.uninstallPackage(HR)).toBe(true);

      expect(slotPackagesOf(registry, type), "hr's package overlay slots").toEqual([]);
      if (ROW_IN_BARE_SLOT.has(type)) return;
      expect(await readsOf(protocol, type)).toEqual({
        atCrm: 'CRM-SHIPPED',
        bare: 'CRM-SHIPPED',
        list: `CRM-SHIPPED@${CRM}`,
      });
    }, 60_000);
  }

  // The live door on `main`: hr saves its own permission set X beside crm's,
  // then hr is uninstalled. Before, `?package=crm` answered hr's set and the
  // read naming no package refused naming hr.
  it('permission: a set hr saved through the save door leaves with hr', async () => {
    const registry = registryOf('permission', ['crm', 'ship', 'hr']);
    const protocol = protocolOf(makeFakeEngine(registry));
    await protocol.saveMetaItem({ type: 'permission', name: X, item: bodyOf('permission', X, 'HR-OWN'), packageId: HR });
    expect(await read(protocol, { type: 'permission', name: X, packageId: HR }), 'saved at hr').toBe('HR-OWN');

    expect(registry.uninstallPackage(HR)).toBe(true);

    expect(await readsOf(protocol, 'permission')).toEqual({
      atCrm: 'CRM-SHIPPED',
      bare: 'CRM-SHIPPED',
      list: `CRM-SHIPPED@${CRM}`,
    });
  }, 60_000);
});

/**
 * CONTROL (ADR-0005): a package-less row of X, the environment's customization
 * of crm's item, is no package's to take. hr's uninstall leaves every read of
 * X answering what it answered before.
 */
describe("CONTROL: a package-less row is kept by another package's uninstall (#41195)", () => {
  // The boot census names the row (a sealed type's environment row beside a shipped item): expected, not asserted here.
  afterEach(() => { vi.restoreAllMocks(); });
  for (const type of READ_TYPES) {
    it(`${type}: the reads of X are what they were`, async () => {
      const registry = registryOf(type, ['crm', 'ship', 'hr']);
      const engine = makeFakeEngine(registry);
      await engine.insert('sys_metadata', {
        type, name: X, organization_id: null, package_id: null, metadata: JSON.stringify(bodyOf(type, X, 'CONTROL')), state: 'active', version: 1,
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const protocol = protocolOf(engine);
      await protocol.loadMetaFromDb();
      const keysBefore = keysOfX(registry, type);
      const before = await readsOf(protocol, type);

      expect(registry.uninstallPackage(HR)).toBe(true);

      expect(keysOfX(registry, type), 'the registry slots of X').toEqual(keysBefore);
      expect(await readsOf(protocol, type)).toEqual(before);
    }, 60_000);
  }
});
