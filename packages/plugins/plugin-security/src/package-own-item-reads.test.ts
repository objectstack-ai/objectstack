// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34402 ruling A 7666203447, R1: the reads] A package's OWN item of a name
 * that another package, one it has no claim on, ships (ADR-0150 D2/D10,
 * ADR-0146 D2 "Outside the closure nothing changes", ADR-0048 §3.3). Lives
 * here because it needs a real `SchemaRegistry` (objectql), which
 * metadata-protocol does not depend on; #34226's halves live here too.
 *
 * Measured on `main` dc4a3087 first (the FROM of every pin below; the table
 * is the card's step-0 report): hr's row was `item: null` at hr's address,
 * left out of hr's list, named by the boot census for deletion, and the read
 * naming no package served crm's item (or, where the row shadows crm's
 * registry slot, hr's).
 *
 * [#34402 R2, #41151] R1 left hr's row in crm's registry slot for ten types
 * (action, hook, webhook, connector, analytics_cube, tool, skill, ai_context,
 * knowledge_source, agent): crm's address answered hr's item. R2 lays a
 * package's own row into its own package's slot, so crm's address, the list
 * and the registry keep crm's item for every type.
 */
import { describe, it, expect } from 'vitest';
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
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed, getOverrideTypeClassification } from '@objectstack/spec/kernel';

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
/** A second package of the `crm` namespace: it shares crm's X (ADR-0150 D2). */
const CRM_TWO = 'com.qa.crm_two';
/** crm's customization pair, with a namespace of its own. */
const CRM_PAIR = `${CRM}.custom`;
/** A package that depends on crm (ADR-0146 D2: inside crm's closure). */
const DEP = 'com.qa.dep';
/** A package that declares no namespace: it meets every holder (ADR-0150 D2), so its X is no own item. */
const NO_NS = 'com.qa.nons';
/** A package id the registry does not list: no namespace can be read for it, so it meets every holder. */
const UNLISTED = 'com.qa.unlisted';
const NS: Record<string, string> = { [CRM]: 'crm', [HR]: 'hr', [CRM_TWO]: 'crm', [CRM_PAIR]: 'crmx', [DEP]: 'dep' };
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
const REFUSED_NAMING_BOTH = `RESOURCE_CONFLICT/409 [${[CRM, HR].sort().join(',')}]`;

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
function registryOf(type: string, steps: ReadonlyArray<'crm' | 'ship' | 'hr' | 'others'>): SchemaRegistry {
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
    if (step === 'others') {
      install(CRM_TWO, { [CRM]: '^1.0.0' });
      install(CRM_PAIR, { [CRM]: '^1.0.0' });
      install(DEP, { [CRM]: '^1.0.0' });
      install(NO_NS);
    }
  }
  return registry;
}
/** The registry a protocol reads, for the slot pins. */
const registryAt = (protocol: Protocol) => (protocol as unknown as { engine: { registry: SchemaRegistry } }).engine.registry;
const protocolOf = (engine: ReturnType<typeof makeFakeEngine>) =>
  new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined) as unknown as Protocol;

/** A boot over the same stored rows: a fresh registry in `steps` order, then the boot load. Answers the protocol and whether the census named a row. */
async function reboot(type: string, steps: ReadonlyArray<'crm' | 'ship' | 'hr' | 'others'>, from: ReturnType<typeof makeFakeEngine>) {
  const engine = makeFakeEngine(registryOf(type, steps));
  for (const [key, row] of from.rows) engine.rows.set(key, { ...row });
  const protocol = protocolOf(engine);
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (line: unknown) => { warnings.push(String(line)); };
  try {
    await protocol.loadMetaFromDb();
  } finally {
    console.warn = warn;
  }
  return { protocol, censusNamed: warnings.some((line) => line.includes('metadata_sealed_overlay_unserved') && line.includes(X)) };
}

const read = async (protocol: Protocol, req: Row): Promise<Answer> => {
  try { return answerOf((await protocol.getMetaItem(req) as { item?: unknown } | null)?.item); } catch (error) { return refusalOf(error); }
};
const listed = async (protocol: Protocol, req: Row): Promise<Answer> => {
  try {
    const items = (await protocol.getMetaItems(req)).items ?? [];
    return items.filter((item) => item?.name === X).map((item) => `${answerOf(item)}@${String(item._packageId)}`).sort().join(' ') || 'null';
  } catch (error) { return refusalOf(error); }
};

/** Every read of X the ruling moves, at hr's address and naming no package. */
async function readsOf(protocol: Protocol, type: string) {
  let layered: Answer;
  try { layered = answerOf((await protocol.getMetaItemLayered({ type, name: X, packageId: HR })).effective); } catch (error) { layered = refusalOf(error); }
  let execution: Answer;
  try { execution = answerOf((await protocol.getMetaItemForExecution({ type, name: X, packageId: HR }) as { item?: unknown } | null)?.item); } catch (error) { execution = refusalOf(error); }
  const layeredDoor = await protocol.packagelessLayeredReadRefusal({ type, name: X });
  return {
    atHr: await read(protocol, { type, name: X, packageId: HR }),
    atCrm: await read(protocol, { type, name: X, packageId: CRM }),
    bare: await read(protocol, { type, name: X }),
    hrList: await listed(protocol, { type, packageId: HR }),
    list: await listed(protocol, { type }),
    layered,
    layeredDoor: layeredDoor === undefined ? 'served' : refusalOf(layeredDoor),
    execution,
    slotAtCrm: answerOf(registryAt(protocol).getPackageScopedItem(type, X, CRM)),
    slotAtHr: answerOf(registryAt(protocol).getPackageScopedItem(type, X, HR)),
    slotEnvelope: (({ _provenance, _packageId }: Row) => `${String(_provenance)}@${String(_packageId)}`)(
      (registryAt(protocol).getPackageScopedItem(type, X, HR) ?? {}) as Row,
    ),
    holders: [...registryAt(protocol).packageScopedHoldersOf(type, X)].sort().join(','),
    legacyAtCrm: answerOf(registryAt(protocol).getItem(type, X, CRM)),
    entries: registryAt(protocol).listItems<Row>(type, undefined, { includeDisabledPackages: true }).filter((item) => item?.name === X).map(answerOf).sort().join(' '),
  };
}

/**
 * [#34402 R2, seat L2 7701777582 S3] The types an own item does not register
 * as, as on `main` (`BORROWED_ENVELOPE_DECLINED_TYPES`): their reads answer
 * hr's row from the store (R1), and the registry keeps crm's item alone.
 */
const UNREGISTERED_OWN_ITEM = new Set(['mapping', 'app', 'page', 'dataset', 'book']);
/**
 * The legacy lookup naming crm, `getItem(type, X, crm)`, answers what it
 * answered on `main` d312da972 (measured, every type): crm's item where hr's
 * row is not registered; hr's body otherwise, because that lookup reads the
 * overlay tier before the caller's composite (#41194, not this change).
 */
const LEGACY_AT_CRM = (type: string) => (UNREGISTERED_OWN_ITEM.has(type) ? 'CRM-SHIPPED' : 'HR-OWN');

type Scenario = 'crm first, row after' | 'hr first, row after' | 'row saved first, crm installed after';
const SCENARIOS: readonly Scenario[] = ['crm first, row after', 'hr first, row after', 'row saved first, crm installed after'];

/**
 * [#34402 ruling A 7666203447, ADR-0150 D2/D10, ADR-0146 D2, ADR-0048 §3.3]
 * hr stores its OWN item X while crm, a package of another namespace that hr
 * does not depend on, ships X. Every read at hr's address serves hr's item,
 * the lists list it beside crm's, the read naming no package refuses naming
 * both, and the boot census does not name it, live and after a reboot, in
 * every install and save order.
 */
describe("a package's own item of a name an unrelated package ships is read at its own address (#34402 R1)", () => {
  for (const type of READ_TYPES) {
    for (const scenario of SCENARIOS) {
      it(`${type}, ${scenario}: served at hr, listed beside crm's, the bare read refuses naming both, live and after a reboot`, async () => {
        const steps = scenario === 'crm first, row after' ? ['crm', 'ship', 'hr'] as const : ['hr', 'crm', 'ship'] as const;
        let engine: ReturnType<typeof makeFakeEngine>;
        let live: Protocol;
        if (scenario === 'row saved first, crm installed after') {
          const registry = registryOf(type, ['hr']);
          engine = makeFakeEngine(registry);
          live = protocolOf(engine);
          await live.saveMetaItem({ type, name: X, item: bodyOf(type, X, 'HR-OWN'), packageId: HR });
          registry.installPackage({ id: CRM, name: CRM, version: '1.0.0', type: 'app', namespace: NS[CRM] } as never, 'authored');
          registry.registerItem(type as never, bodyOf(type, X, 'CRM-SHIPPED') as never, 'name' as never, CRM);
        } else {
          engine = makeFakeEngine(registryOf(type, steps));
          await engine.insert('sys_metadata', {
            type, name: X, organization_id: null, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'HR-OWN')), state: 'active', version: 1,
          });
          live = protocolOf(engine);
          await live.loadMetaFromDb();
        }
        const booted = await reboot(type, steps, engine);
        const entries: string[] = [];
        for (const [when, protocol] of [['live', live], ['after a reboot', booted.protocol]] as const) {
          const got = await readsOf(protocol, type);
          entries.push(got.entries);
          // FROM (main dc4a3087): `null` at hr's address and in hr's list.
          expect(got.atHr, `${when}: ?package=hr`).toBe('HR-OWN');
          expect(got.hrList, `${when}: ?package=hr list`).toBe(`HR-OWN@${HR}`);
          expect(got.layered, `${when}: /layers?package=hr effective`).toBe('HR-OWN');
          expect(got.execution, `${when}: execution read at hr`).toBe('HR-OWN');
          // FROM: crm's item (or, where the row shadows crm's registry slot, hr's), by the package's absence.
          expect(got.bare, `${when}: the read naming no package`).toBe(REFUSED_NAMING_BOTH);
          expect(got.layeredDoor, `${when}: /layers naming no package`).toBe(REFUSED_NAMING_BOTH);
          expect(got.list, `${when}: the list naming no package`).toContain(`HR-OWN@${HR}`);
          // [#34402 R2, #41151] FROM (R1): for action, hook, webhook, connector, analytics_cube,
          // tool, skill, ai_context, knowledge_source and agent, hr's row shadowed crm's registry
          // slot, so crm's address answered HR-OWN and the list missed crm's item. TO: hr's own
          // row stands in hr's own slot, so crm's address keeps crm's item, for every type.
          expect(got.atCrm, `${when}: ?package=crm`).toBe('CRM-SHIPPED');
          expect(got.list, `${when}: the list naming no package`).toBe(`CRM-SHIPPED@${CRM} HR-OWN@${HR}`);
          expect(got.slotAtCrm, `${when}: registry slot at crm`).toBe('CRM-SHIPPED');
          if (UNREGISTERED_OWN_ITEM.has(type)) {
            // As on `main`: hr's row is not registered, so the registry holds crm's item alone.
            expect(got.slotAtHr, `${when}: registry slot at hr`).toBe('null');
            expect(got.holders, `${when}: registry holders`).toBe(CRM);
          } else {
            expect(got.slotAtHr, `${when}: registry slot at hr`).toBe('HR-OWN');
            expect(got.holders, `${when}: registry holders`).toBe([CRM, HR].sort().join(','));
            // The slot's copy keeps the row's tenant provenance, under hr, never a package's envelope.
            expect(got.slotEnvelope, `${when}: registry slot envelope at hr`).toBe(`org@${HR}`);
          }
          expect(got.legacyAtCrm, `${when}: the legacy lookup naming crm`).toBe(LEGACY_AT_CRM(type));
        }
        // [#34402 R2, seat L2 7701777582 S4] The live registry keeps as many entries of X as a restart's.
        expect(entries[0], 'registry entries of X, live vs after a reboot').toBe(entries[1]);
        // FROM: the census named hr's row "served by no read" and prescribed deleting it.
        expect(booted.censusNamed, 'boot census').toBe(false);
      }, 60_000);
    }
  }
});

/**
 * [#34402 R2, L1-a 7699249129 R1, #37500 ruling 7626610023] Uninstalling
 * either package keeps the stored row ("保留为散落内容") and the same process
 * answers what a restart answers. FROM (R2 at 6d0f2c3f): with hr uninstalled,
 * hr's row is no package's own item any more (an unlisted package meets every
 * holder), so the hydrator declined it, found hr's copy still in hr's overlay
 * slot, and re-hydrated the same row without end: the type's next read never
 * returned. TO: the stranger arm retires the row's own package's slot, and
 * the next read returns the restart's readings.
 */
describe("uninstalling either package answers what a restart answers (#34402 R2)", () => {
  async function snapshot(protocol: Protocol, type: string) {
    const registry = registryAt(protocol);
    return {
      atCrm: await read(protocol, { type, name: X, packageId: CRM }),
      atHr: await read(protocol, { type, name: X, packageId: HR }),
      bare: await read(protocol, { type, name: X }),
      slotAtCrm: answerOf(registry.getPackageScopedItem(type, X, CRM)),
      slotAtHr: answerOf(registry.getPackageScopedItem(type, X, HR)),
      holders: [...registry.packageScopedHoldersOf(type, X)].sort().join(','),
      // [seat L2 7701777582 S4] One registry entry per stored row, as a restart registers.
      entries: registry.listItems<Row>(type, undefined, { includeDisabledPackages: true }).filter((item) => item?.name === X).map(answerOf).sort().join(' '),
    };
  }
  for (const type of READ_TYPES) {
    for (const gone of [HR, CRM]) {
      it(`${type}: ${gone === HR ? 'hr, the own item\'s package' : 'crm, the shipper'}, uninstalled`, async () => {
        const row = {
          type, name: X, organization_id: null, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'HR-OWN')), state: 'active', version: 1,
        };
        const engine = makeFakeEngine(registryOf(type, ['crm', 'ship', 'hr']));
        await engine.insert('sys_metadata', row);
        const live = protocolOf(engine);
        await live.loadMetaFromDb();
        registryAt(live).uninstallPackage(gone);
        // The type's next read: FROM never returned (gone = hr).
        await live.getMetaItems({ type });
        const restarted = await reboot(type, gone === HR ? ['crm', 'ship'] : ['hr'], engine);
        expect(await snapshot(live, type)).toEqual(await snapshot(restarted.protocol, type));
      }, 60_000);
    }
  }
});

/**
 * [#34402 R2, seat L2 7701777582 M1] A declined row of the same name beside
 * hr's own item: the environment's package-less leftover (#32568, named by
 * the census), or a stranger's row (a package that declares no namespace).
 * FROM (R2 at e813175e): with the package-less row, the hydrator's
 * package-less arm asked `getItem`, which answers the overlay tier first, so
 * it met hr's own item (tenant-authored), walked the package-less restore,
 * which re-registers hr's row, and met it again: the boot load (hr's row read
 * first) or the type's next list read never returned. TO: the arm asks for
 * its own row's copy only (the environment-scoped entry), so it stops, and
 * the readings, the entry count included, equal a restart's.
 */
describe("a declined row beside hr's own item of the same name answers what a restart answers (#34402 R2)", () => {
  async function snapshot(protocol: Protocol, type: string) {
    const registry = registryAt(protocol);
    return {
      atCrm: await read(protocol, { type, name: X, packageId: CRM }),
      atHr: await read(protocol, { type, name: X, packageId: HR }),
      bare: await read(protocol, { type, name: X }),
      slotAtCrm: answerOf(registry.getPackageScopedItem(type, X, CRM)),
      slotAtHr: answerOf(registry.getPackageScopedItem(type, X, HR)),
      holders: [...registry.packageScopedHoldersOf(type, X)].sort().join(','),
      entries: registry.listItems<Row>(type, undefined, { includeDisabledPackages: true }).filter((item) => item?.name === X).map(answerOf).sort().join(' '),
    };
  }
  const OWN_ROW = (type: string) => ({
    type, name: X, organization_id: null, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'HR-OWN')), state: 'active', version: 1,
  });
  // A `permission` row is read per package (#34224) and never declined, so it has no declined row to stand beside.
  for (const type of READ_TYPES.filter((t) => t !== 'permission')) {
    for (const beside of [null, NO_NS] as const) {
      for (const order of ['own row first', 'declined row first'] as const) {
        it(`${type}: ${beside === null ? 'a package-less row' : 'a stranger\'s row'}, ${order}`, async () => {
          const steps = ['crm', 'ship', 'hr', 'others'] as const;
          const declined = {
            type, name: X, organization_id: null, package_id: beside, metadata: JSON.stringify(bodyOf(type, X, 'CONTROL')), state: 'active', version: 1,
          };
          const engine = makeFakeEngine(registryOf(type, steps));
          for (const row of order === 'own row first' ? [OWN_ROW(type), declined] : [declined, OWN_ROW(type)]) await engine.insert('sys_metadata', row);
          const live = protocolOf(engine);
          // The boot load, then the type's next list read: FROM, one of the two never returned.
          await live.loadMetaFromDb();
          await live.getMetaItems({ type });
          const restarted = await reboot(type, steps, engine);
          const got = await snapshot(live, type);
          expect(got.atHr, '?package=hr').toBe('HR-OWN');
          expect(got.atCrm, '?package=crm').toBe('CRM-SHIPPED');
          expect(got).toEqual(await snapshot(restarted.protocol, type));
        }, 60_000);
      }
    }
  }
});

/**
 * The types whose declined stored row neither the registry nor a package
 * slot serves: their reads answer from the shipped item alone, so a declined
 * row's address, crm's address and the bare read are pinned exactly. A
 * package-less `flow` row and a `flow` row of crm's pair still register as
 * they are (the boot pull reports the first, #20913), so for `flow` only the
 * declined STRANGER rows are pinned ({@link DECLINED_STRANGER_ROW_UNSERVED});
 * a `permission` row is read per package (#34224), never declined, so it is
 * not pinned here.
 *
 * [#34402 R2, #41151] FROM (R1, and `main`): for action, hook, webhook,
 * connector, analytics_cube, tool, skill, ai_context, knowledge_source and
 * agent, a declined row bound to a package that neither ships the name nor
 * is a shipper's pair (a co-owner's, a declared override the reads do not
 * serve, a dependent's, a package with no namespace or one the registry does
 * not list) was registered by name, so it
 * stood in crm's registry slot: `?package=crm` and the runtime served the
 * row's body. TO: such a row is not registered, as a declined package-less
 * row was not (#32568), and crm's address serves crm's item.
 */
const DECLINED_ROW_UNSERVED = { has: (type: string) => type !== 'flow' && type !== 'permission' };
/**
 * [#41341] …and a declined row bound to a package that neither ships the name
 * nor is a shipper's pair, which for `flow` is no longer registered either.
 * FROM: the flow row stood in the bare slot under its own package, which the
 * registry counted as a second holder, so its own address served the row's
 * body and the read naming no package refused naming both. TO: as the ten
 * types above.
 */
const DECLINED_STRANGER_ROW_UNSERVED = { has: (type: string) => DECLINED_ROW_UNSERVED.has(type) || type === 'flow' };
/** The five types whose declined row no slot served on `main` either: there a shipper's pair's row is declined too. */
const DECLINED_PAIR_ROW_UNSERVED = new Set(['mapping', 'app', 'page', 'dataset', 'book']);
const OVERRIDABLE = (type: string) => getOverrideTypeClassification(type)?.disposition === 'overridable';

/**
 * [#34402 R2, seat L2 7704344496 M2] A package-less row registered while the
 * name is free, then the shipper installed live: the next list read declines
 * the row and heals its stale copy, so the registry answers what a restart
 * answers. FROM (R2 at a3209d5e): the heal asked for an environment-scoped
 * entry, which a shipped name never has, so the copy stayed: `getItem` and
 * crm's slot answered the declined row's body until a restart. Alone, and
 * beside hr's own item in both orders.
 */
describe("a package-less row registered before the shipper arrived is healed live (#34402 R2)", () => {
  async function snapshot(protocol: Protocol, type: string) {
    const registry = registryAt(protocol);
    return {
      bareLookup: answerOf(registry.getItem(type, X)),
      slotAtCrm: answerOf(registry.getPackageScopedItem(type, X, CRM)),
      slotAtHr: answerOf(registry.getPackageScopedItem(type, X, HR)),
      entries: registry.listItems<Row>(type, undefined, { includeDisabledPackages: true }).filter((item) => item?.name === X).map(answerOf).sort().join(' '),
    };
  }
  const row = (type: string, packageId: string | null, caption: string) => ({
    type, name: X, organization_id: null, package_id: packageId, metadata: JSON.stringify(bodyOf(type, X, caption)), state: 'active', version: 1,
  });
  for (const type of READ_TYPES.filter((t) => DECLINED_ROW_UNSERVED.has(t))) {
    for (const beside of ['alone', 'own row first', 'package-less row first'] as const) {
      it(`${type}: ${beside}`, async () => {
        const rows = beside === 'alone' ? [row(type, null, 'CONTROL')]
          : beside === 'own row first' ? [row(type, HR, 'HR-OWN'), row(type, null, 'CONTROL')]
          : [row(type, null, 'CONTROL'), row(type, HR, 'HR-OWN')];
        const registry = registryOf(type, ['hr']);
        const engine = makeFakeEngine(registry);
        for (const stored of rows) await engine.insert('sys_metadata', stored);
        const live = protocolOf(engine);
        await live.loadMetaFromDb();
        registry.installPackage({ id: CRM, name: CRM, version: '1.0.0', type: 'app', namespace: NS[CRM] } as never, 'authored');
        registry.registerItem(type as never, bodyOf(type, X, 'CRM-SHIPPED') as never, 'name' as never, CRM);
        await live.getMetaItems({ type });
        const restarted = await reboot(type, ['hr', 'crm', 'ship'], engine);
        const got = await snapshot(live, type);
        expect(got.slotAtCrm, 'registry slot at crm').toBe('CRM-SHIPPED');
        expect(got).toEqual(await snapshot(restarted.protocol, type));
      }, 60_000);
    }
  }
});

/**
 * [#34402 R2, L1-a N3 on #41163] Disabling either package moves only that
 * package's item: hr's own item is withheld while hr is off and crm's keeps
 * its address; while crm is off, hr's own item is the one holder, so the read
 * naming no package serves it. FROM (R1): with crm off, the bare `action`
 * read answered null: it served hr's slotted row under no package, so it took
 * crm's envelope and was withheld as a disabled package's item.
 */
describe("disabling one package moves only its own item (#34402 R2)", () => {
  for (const type of READ_TYPES) {
    it(`${type}: hr disabled, then crm disabled`, async () => {
      const steps = ['crm', 'ship', 'hr'] as const;
      const engine = makeFakeEngine(registryOf(type, steps));
      await engine.insert('sys_metadata', {
        type, name: X, organization_id: null, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'HR-OWN')), state: 'active', version: 1,
      });
      const protocol = protocolOf(engine);
      await protocol.loadMetaFromDb();
      const registry = registryAt(protocol);
      const packageOf = async (req: Row) => {
        try { return String((await protocol.getMetaItem(req) as { item?: Row } | null)?.item?._packageId); } catch (error) { return refusalOf(error); }
      };
      registry.disablePackage(HR);
      expect(await read(protocol, { type, name: X, packageId: HR }), 'hr off: ?package=hr').toBe('null');
      expect(await read(protocol, { type, name: X, packageId: CRM }), 'hr off: ?package=crm').toBe('CRM-SHIPPED');
      expect(await read(protocol, { type, name: X }), 'hr off: the read naming no package').toBe('CRM-SHIPPED');
      expect(await packageOf({ type, name: X }), "hr off: the bare answer's package").toBe(CRM);
      registry.enablePackage(HR);
      registry.disablePackage(CRM);
      expect(await read(protocol, { type, name: X, packageId: CRM }), 'crm off: ?package=crm').toBe('null');
      expect(await read(protocol, { type, name: X, packageId: HR }), 'crm off: ?package=hr').toBe('HR-OWN');
      // FROM (R1 31e145bf6): `null` for action, the one type whose bare read served hr's item under crm's envelope.
      expect(await read(protocol, { type, name: X }), 'crm off: the read naming no package').toBe('HR-OWN');
      expect(await packageOf({ type, name: X }), "crm off: the bare answer's package").toBe(HR);
    }, 60_000);
  }
});

/**
 * CONTROLS: a row that customizes crm's item, or is no package's own item,
 * is judged as on `main` (measured, every type): the boot census names it,
 * its address serves nothing of it, and the read naming no package answers as
 * before. [#34402 R2] What moves is the registry slot only: a declined row no
 * longer stands in crm's (see {@link DECLINED_ROW_UNSERVED}). [#41341] One
 * declined row moves at its address too: a `flow` row bound to a package that
 * neither ships the name nor is crm's pair (a co-owner's, an override the reads
 * do not serve, a dependent's, a package with no namespace or one the registry
 * does not list). On `main` its own address served the row's body and the read
 * naming no package refused naming both; now its address serves nothing of it
 * and the bare read serves crm's item (see {@link DECLINED_STRANGER_ROW_UNSERVED}).
 */
describe("CONTROL: a row that is no package's own item is judged as before, a declined bound flow row excepted (#34402 R1, #41341)", () => {
  /** `atOwn`: what the row's own address answers, as on `main` (a pair reads its base's item). */
  const CONTROLS: ReadonlyArray<{ what: string; packageId: string | null; atOwn?: Answer; extra?: Row; applies?: (type: string) => boolean }> = [
    { what: "a package of crm's namespace (a co-owner, ADR-0150 D2)", packageId: CRM_TWO, atOwn: 'null' },
    { what: "crm's customization pair, declaring no override", packageId: CRM_PAIR, atOwn: 'CRM-SHIPPED' },
    { what: 'no package', packageId: null },
    { what: "hr, declaring it overrides crm's item", packageId: HR, atOwn: 'null', extra: { overrides: { package: CRM } } },
    { what: 'a dependent of crm, on a type a declared override applies to (ADR-0146 D2)', packageId: DEP, atOwn: 'null', applies: OVERRIDABLE },
    { what: 'a package that declares no namespace (it meets every holder, ADR-0150 D2)', packageId: NO_NS, atOwn: 'null' },
    { what: 'a package id the registry does not list', packageId: UNLISTED, atOwn: 'null' },
  ];
  for (const type of READ_TYPES) {
    for (const control of CONTROLS) {
      if (control.applies !== undefined && !control.applies(type)) continue;
      it(`${type}: ${control.what}`, async () => {
        const steps = ['crm', 'ship', 'hr', 'others'] as const;
        const engine = makeFakeEngine(registryOf(type, steps));
        await engine.insert('sys_metadata', {
          type, name: X, organization_id: null, package_id: control.packageId,
          metadata: JSON.stringify({ ...bodyOf(type, X, 'CONTROL'), ...(control.extra ?? {}) }), state: 'active', version: 1,
        });
        const booted = await reboot(type, steps, engine);
        // `permission` is read per package since #34224 and never named by the census.
        expect(booted.censusNamed, 'boot census').toBe(type !== 'permission');
        if (control.packageId === CRM_PAIR && DECLINED_ROW_UNSERVED.has(type) && !DECLINED_PAIR_ROW_UNSERVED.has(type)) {
          // [#32692] Kept: a shipper's pair's row registers as that shipper's item, so crm's address serves it.
          expect(await read(booted.protocol, { type, name: X, packageId: CRM }), '?package=crm').toBe('CONTROL');
        } else if (control.packageId === null || control.packageId === CRM_PAIR ? DECLINED_ROW_UNSERVED.has(type) : DECLINED_STRANGER_ROW_UNSERVED.has(type)) {
          if (control.packageId !== null) {
            expect(await read(booted.protocol, { type, name: X, packageId: control.packageId }), `?package=${control.packageId}`).toBe(control.atOwn);
          }
          expect(await read(booted.protocol, { type, name: X }), 'the read naming no package').toBe('CRM-SHIPPED');
          expect(await read(booted.protocol, { type, name: X, packageId: CRM }), '?package=crm').toBe('CRM-SHIPPED');
        }
      }, 60_000);
    }
  }
});

/**
 * [ADR-0146 D2] Only a type a declared override applies to refuses a
 * dependent's same-named item ("never kept as that package's own item").
 * On any other type a dependent of crm that stores X holds its own item, as
 * an unrelated package does: served at its address, named by no census, and
 * the read naming no package refuses naming both.
 */
describe("a dependent's own item of a type no declared override applies to is read at its own address (#34402 R1)", () => {
  for (const type of READ_TYPES.filter((t) => !OVERRIDABLE(t) && t !== 'permission')) {
    it(`${type}: a dependent of crm stores X`, async () => {
      const steps = ['crm', 'ship', 'hr', 'others'] as const;
      const engine = makeFakeEngine(registryOf(type, steps));
      await engine.insert('sys_metadata', {
        type, name: X, organization_id: null, package_id: DEP, metadata: JSON.stringify(bodyOf(type, X, 'CONTROL')), state: 'active', version: 1,
      });
      const booted = await reboot(type, steps, engine);
      expect(booted.censusNamed, 'boot census').toBe(false);
      expect(await read(booted.protocol, { type, name: X, packageId: DEP }), `?package=${DEP}`).toBe('CONTROL');
      expect(await read(booted.protocol, { type, name: X }), 'the read naming no package')
        .toBe(`RESOURCE_CONFLICT/409 [${[CRM, DEP].sort().join(',')}]`);
    }, 60_000);
  }
});
