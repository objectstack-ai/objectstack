// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43367, ADR-0146 D11] The receipt of a metadata delete naming a read-only
 * package that ships the item, where the environment's customization is a row
 * bound to no package.
 *
 * Package `crm` is deployed as code and ships X; the environment stores its
 * own row of X bound to no package, and the read naming crm serves that row.
 * The delete naming no package is closed (`403 NOT_OVERRIDABLE`): the
 * customization is removed in crm's `.custom` pair, once `os migrate
 * packageless-overlays` has moved it there.
 *
 * ## FROM (measured on `main` bd2873e0 over this file's composition)
 *
 * The delete naming crm answered `200`, `reset: false`, "No row of … is bound
 * to package 'com.qa.crm', so nothing was deleted: its package-less row
 * remains.", and nothing said where the customization is removed.
 *
 * ## TO (pinned here)
 *
 * The same receipt, followed by the sentence of the `403`, and nothing is
 * removed. Only where the read naming crm serves the environment's row; every
 * other receipt is the one it was. Followed step by step, the sentence works:
 * the move, then the delete naming the pair, and crm's own item is served.
 *
 * ## The composition
 *
 * A REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the
 * REAL `PackageServicePlugin`, `ObjectStackProtocolImplementation` and
 * `HttpDispatcher`, and for the last table the REAL `RestServer`. crm is
 * registered as a booted code package (`registerApp`). The move is the
 * protocol's `migratePackagelessOverlays`, the call `os migrate
 * packageless-overlays --apply` makes.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
import { RestServer } from '@objectstack/rest';
// Paid during collection, not inside a case's clock: the state store loads it lazily.
import '@objectstack/metadata';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadDisabledPackageIds } from './package-state-store.js';

const CRM = 'com.qa.crm';
const PAIR = `${CRM}.custom`;
const HR = 'com.qa.hr';
const ENV = 'platform';
const COMMAND = 'os migrate packageless-overlays';
type Row = Record<string, any>;

const CALLER: any = {
  request: {},
  environmentId: ENV,
  executionContext: { userId: 'u_admin', isSystem: true, systemPermissions: ['manage_metadata', 'manage_knowledge_sources'], tenantId: 'org_acme' },
};
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});
const homeBefore = process.env.OS_HOME;
beforeAll(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterAll(() => {
  vi.restoreAllMocks();
  if (homeBefore === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = homeBefore;
});
const newDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'os-43367-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// Which packages are disabled is kept under OS_HOME: one home per case.
beforeEach(() => { process.env.OS_HOME = newDir(); });

/** A spec-valid body per type, over the create seed where the type has one. */
const BODY: Record<string, Row> = {
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
  view: { object: 'sys_user', viewKind: 'list', config: { type: 'grid', data: { provider: 'object', object: 'sys_user' }, columns: ['name'] } },
  action: { type: 'script', body: { language: 'js', source: 'return 1;' } },
  dataset: { object: 'sys_user', dimensions: [], measures: [] },
  tool: { description: 'p', parameters: {}, binding: { type: 'flow', name: 'qa_probe_flow' }, effect: 'write' },
  skill: { description: 'p', instructions: 'do it', tools: [] },
  permission: { objects: {} },
  book: { groups: [] },
  object_extension: { extend: 'sys_metadata' },
  doc: { content: '# x' },
  flow: { type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }], edges: [{ id: 'e1', source: 'start', target: 'end' }] },
};
/** X, spelled as the type takes it: a view item's name is qualified. */
const nameOf = (type: string) => (type === 'view' ? 'qa_shared.x' : 'qa_shared_x');
const SHIPPED = 'Shipped by crm';
const ENV_LABEL = 'environment customization';
const bodyOf = (type: string, label: string): Row => ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(BODY[type] ?? {}), name: nameOf(type), label });

const REGISTRY = DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowRuntimeCreate?: boolean; allowEnvironmentOverlay?: boolean }>;
/** Every type an administrator can write at runtime, derived as the doors derive it. */
const TYPES = REGISTRY.filter((e) => e.allowRuntimeCreate === true || e.allowEnvironmentOverlay === true).map((e) => e.type).filter((t) => t !== 'package');
/** The types an environment customizes, whose delete naming no package ADR-0146 D11 closes. */
const OVERLAY_TYPES = REGISTRY.filter((e) => e.allowEnvironmentOverlay === true).map((e) => e.type);

/** One holder per name in a deployment: a package that ships a name the environment already holds is refused at registration (ADR-0048), so these have no `shipped last`. */
const ONE_HOLDER_TYPES = ['permission', 'position', 'capability'];

type Order = 'shipped first' | 'shipped last';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const KERNELS = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]] as const;

interface Cell {
  types: readonly string[];
  order?: Order;
  environmentId?: string | undefined;
  /** `code`: deployed as code. `kernel`: a platform package. `writable`: installed through the door. */
  crm?: 'code' | 'kernel' | 'writable';
  /** The state of the environment's row. */
  state?: 'active' | 'draft';
  /** A database an earlier process of the cell filled: this one is a later start, and lays nothing. */
  dir?: string;
}

/** crm ships X of each type, and the environment's row of each is laid in the store and hydrated. */
async function cell({ types, order = 'shipped first', environmentId, crm = 'code', state = 'active', dir }: Cell) {
  const db = dir ?? newDir();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(db, 'data.sqlite') }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
  engine.registry.setInitialDisabledPackageIds(loadDisabledPackageIds(ENV));

  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, environmentId, 'package-author') as any;
  services.set('protocol', protocol);
  const get = (name: string) => services.get(name) ?? null;
  const dispatcher = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) } as any);

  const manifest = (id: string, namespace: string, more: Row = {}) => ({ id, name: namespace, version: '1.0.0', type: 'app', namespace, ...more });
  if (crm === 'writable') await protocol.installPackage({ manifest: manifest(CRM, 'crm') });
  else if (crm === 'kernel') engine.registry.installPackage(manifest(CRM, 'crm', { scope: 'cloud' }) as any, 'code');
  else engine.registerApp(manifest(CRM, 'crm') as any);
  const ship = () => { for (const type of types) engine.registry.registerItem(type as any, bodyOf(type, SHIPPED) as any, 'name' as any, CRM); };
  const lay = async (type: string, packageId: string | null, label: string, laid = 'active') => {
    await (engine as any).insert('sys_metadata', {
      type, name: nameOf(type), package_id: packageId, metadata: JSON.stringify(bodyOf(type, label)), state: laid, version: 1,
    }, { context: { isSystem: true } });
  };
  if (order === 'shipped first') ship();
  if (dir === undefined) for (const type of types) await lay(type, null, ENV_LABEL, state);
  await protocol.loadMetaFromDb();
  if (order === 'shipped last') ship();

  return {
    dir: db,
    engine,
    protocol,
    lay,
    install: (id: string, namespace: string) => protocol.installPackage({ manifest: manifest(id, namespace) }),
    toggle: async (id: string, verb: 'enable' | 'disable') => {
      const { response } = await dispatcher.handlePackages(`/${id}/${verb}`, 'PATCH', undefined, {}, CALLER);
      expect(response?.status, `${verb} ${id}`).toBe(200);
    },
    /** The packages X's rows are bound to, `null` for the row bound to none, sorted. */
    rows: async (type: string, of = 'active') => ((await engine.find('sys_metadata', { where: { type, name: nameOf(type), state: of } })) as any[])
      .map((r) => (r.package_id ?? null) as string | null).sort(),
    /** The label the read serves, or `null` where it refuses. */
    read: (type: string, packageId?: string) => protocol.getMetaItem({ type, name: nameOf(type), ...(packageId ? { packageId } : {}) }).then(
      (answer: any) => answer?.item?.label ?? null,
      (e: any) => ((e?.status >= 400 && e?.status < 500) ? null : Promise.reject(e)),
    ) as Promise<string | null>,
    del: (type: string, more: Row = {}) => protocol.deleteMetaItem({ type, name: nameOf(type), ...more }).then(
      (r: any) => ({ success: r?.success, reset: r?.reset, message: String(r?.message) }),
      (e: any) => ({ code: e?.code, status: e?.status, message: String(e?.message) }),
    ) as Promise<Row>,
  };
}

/** The receipt `main` answers: nothing removed, and what remains. */
const nothingDeleted = (type: string, packageId: string, remains = 'its package-less row remains') => ({
  success: true,
  reset: false,
  message: `No row of ${type}/${nameOf(type)} is bound to package '${packageId}', so nothing was deleted: ${remains}.`,
});
/** The sentence that says where a customization is removed: the refusal of the delete naming no package. */
const closed = async (p: Awaited<ReturnType<typeof cell>>, type: string): Promise<string> => {
  const bare = await p.del(type);
  expect(bare, `the delete of ${type} naming no package`).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
  return bare.message;
};

describe('[#43367] the delete naming a read-only package says where the environment\'s customization is removed', () => {
  it('the derived types: the five an environment customizes, among every type written at runtime', () => {
    expect([...OVERLAY_TYPES].sort()).toEqual(['dashboard', 'email_template', 'report', 'translation', 'view']);
    expect(TYPES).toEqual(expect.arrayContaining([...OVERLAY_TYPES, 'page', 'app', 'flow', 'action', 'form', 'permission', 'position', 'object']));
  });

  it('dashboard: the whole receipt', async () => {
    const p = await cell({ types: ['dashboard'], environmentId: 'env_qa' });
    expect(await p.del('dashboard', { packageId: CRM })).toEqual({
      success: true,
      reset: false,
      message: "No row of dashboard/qa_shared_x is bound to package 'com.qa.crm', so nothing was deleted: its package-less row remains. "
        + "'dashboard/qa_shared_x' ships in 'com.qa.crm': remove its customization from 'com.qa.crm.custom' (?package=com.qa.crm.custom). "
        + 'A write naming no package is closed where `os migrate packageless-overlays` can move its row (ADR-0146 D11); '
        + "a package-less row stored before it is served until that command moves it into 'com.qa.crm.custom'.",
    });
  }, 60_000);

  for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`every type · ${kernel} · ${order}: said for those five, in the words of the 403, and for no other type; nothing is removed`, async () => {
      const types = order === 'shipped first' ? TYPES : TYPES.filter((type) => !ONE_HOLDER_TYPES.includes(type));
      const p = await cell({ types, order, environmentId });
      const guided: string[] = [];
      for (const type of types) {
        const answer = await p.del(type, { packageId: CRM });
        expect(await p.rows(type), type).toEqual([null]);
        if (!answer.message.includes(COMMAND) && !answer.message.includes(PAIR)) continue;
        guided.push(type);
        expect(await p.read(type, CRM), `${type}: the read naming crm`).toBe(ENV_LABEL);
        const receipt = nothingDeleted(type, CRM);
        expect(answer).toEqual({ ...receipt, message: `${receipt.message} ${await closed(p, type)}` });
        expect(answer.message).toContain(COMMAND);
        expect(answer.message).toContain(`?package=${PAIR}`);
      }
      expect(guided.sort()).toEqual([...OVERLAY_TYPES].sort());
    }, 60_000);
  }

  for (const order of ORDERS) for (const hr of ['enabled', 'disabled'] as const) {
    it(`beside hr's own item, hr ${hr} · ${order}: the receipt names the rows that remain, then says where`, async () => {
      const p = await cell({ types: ['dashboard'], order, environmentId: 'env_qa' });
      await p.install(HR, 'hr');
      await p.lay('dashboard', HR, 'hr own');
      await p.protocol.loadMetaFromDb();
      if (hr === 'disabled') await p.toggle(HR, 'disable');
      expect(await p.read('dashboard', CRM)).toBe(ENV_LABEL);

      const answer = await p.del('dashboard', { packageId: CRM });

      expect(answer).toMatchObject({ success: true, reset: false });
      expect(answer.message.endsWith(` ${await closed(p, 'dashboard')}`), answer.message).toBe(true);
      // hr ships nothing: the delete naming it is hr's own, never crm's sentence.
      if (hr === 'disabled') expect(answer.message).not.toContain(HR);
      expect(await p.rows('dashboard')).toEqual([HR, null]);
    }, 60_000);
  }
});

describe('[#43367] the sentence can be followed: the move, then the delete naming the pair', () => {
  for (const type of OVERLAY_TYPES) for (const order of ORDERS) {
    it(`${type} · ${order}: another process moves the row, and the running server's delete naming the pair serves crm's item again`, async () => {
      const p = await cell({ types: [type], order, environmentId: 'env_qa' });
      expect((await p.del(type, { packageId: CRM })).message).toContain(COMMAND);

      // `os migrate packageless-overlays --apply` boots its own process over the server's database.
      const command = await cell({ types: [type], environmentId: undefined, dir: p.dir });
      const { outcomes } = await command.protocol.migratePackagelessOverlays({ actor: COMMAND });
      expect(outcomes).toEqual([expect.objectContaining({ outcome: 'moved', packageId: PAIR })]);
      expect(await p.rows(type)).toEqual([PAIR]);
      // Moved, the row that remains is the pair's: the receipt names it, and no command is left to run.
      expect(await p.del(type, { packageId: CRM })).toEqual(nothingDeleted(type, CRM, `its row bound to package '${PAIR}' remains`));

      expect(await p.del(type, { packageId: PAIR })).toMatchObject({ success: true, reset: true });
      expect(await p.rows(type)).toEqual([]);
      expect(await p.read(type, CRM)).toBe(SHIPPED);
      const restarted = await cell({ types: [type], environmentId: 'env_qa', dir: p.dir });
      expect(await restarted.read(type, CRM)).toBe(SHIPPED);
    }, 60_000);
  }
});

describe('[#43367] CONTROL: every other receipt is the one it was', () => {
  for (const order of ORDERS) {
    it(`a writable crm · ${order}: the delete naming it removes the customization, so there is nowhere else to point to`, async () => {
      const p = await cell({ types: OVERLAY_TYPES, order, environmentId: 'env_qa', crm: 'writable' });
      for (const type of OVERLAY_TYPES) {
        const answer = await p.del(type, { packageId: CRM });
        expect(answer, type).toMatchObject({ success: true, reset: true });
        expect(answer.message).not.toContain(COMMAND);
        expect(await p.rows(type), type).toEqual([]);
      }
    }, 60_000);

    it(`a package that ships nothing of the name, installed or not, and the pair before the move · ${order}`, async () => {
      const p = await cell({ types: OVERLAY_TYPES, order, environmentId: 'env_qa' });
      await p.install(HR, 'hr');
      for (const type of OVERLAY_TYPES) for (const id of [HR, 'com.qa.nobody', PAIR]) {
        expect(await p.del(type, { packageId: id }), `${type} naming ${id}`).toEqual(nothingDeleted(type, id));
      }
    }, 60_000);

    // The door disables no package deployed as code (`422`), so the registry is told, as a stored state would.
    it(`crm disabled · ${order}: the read naming it serves no customization, so the receipt points nowhere`, async () => {
      const p = await cell({ types: OVERLAY_TYPES, order, environmentId: 'env_qa' });
      p.engine.registry.disablePackage(CRM);
      const said: Row = {};
      for (const type of OVERLAY_TYPES) {
        const served = await p.read(type, CRM);
        const { message } = await p.del(type, { packageId: CRM });
        said[type] = { served, guided: message.includes(COMMAND) };
      }
      expect(said).toEqual(Object.fromEntries(OVERLAY_TYPES.map((type) => [type, { served: null, guided: false }])));
    }, 60_000);
  }

  it('a kernel package has no pair: the receipt says what the 403 says there, and names neither a pair nor the command', async () => {
    const p = await cell({ types: OVERLAY_TYPES, environmentId: 'env_qa', crm: 'kernel' });
    for (const type of OVERLAY_TYPES) {
      const answer = await p.del(type, { packageId: CRM });
      const receipt = nothingDeleted(type, CRM);
      expect(answer).toEqual({ ...receipt, message: `${receipt.message} ${await closed(p, type)}` });
      expect(answer.message).toContain('kernel objects are not customizable in this version');
      expect(answer.message).not.toContain(PAIR);
      expect(answer.message).not.toContain(COMMAND);
      expect(await p.rows(type)).toEqual([null]);
    }
  }, 60_000);

  it('a draft discard naming crm: the environment\'s draft is discarded naming no package, so the receipt stays as it was', async () => {
    const p = await cell({ types: ['dashboard'], environmentId: 'env_qa', state: 'draft' });
    expect(await p.del('dashboard', { packageId: CRM, state: 'draft' })).toEqual({
      success: true,
      reset: false,
      message: `No pending draft of dashboard/${nameOf('dashboard')} is bound to package '${CRM}', so nothing was discarded: its package-less draft remains.`,
    });
    expect(await p.del('dashboard', { state: 'draft' })).toMatchObject({ success: true, reset: true });
  }, 60_000);
});

/**
 * [#44202, ADR-0146 D11] The item is customized in crm's pair, and an older
 * customization of it is still stored under no package. A delete that removes
 * the pair's row brings the older one back into view: the receipt says so, and
 * how that one is removed.
 *
 * FROM (`main` fc1962f7): the same rows were removed, and the receipt ended at
 * "its package-less row remains".
 */
describe('[#44202] an older customization shows again after the delete: the receipt says so, and how to remove it', () => {
  const OLDER = 'older customization';
  const SHOWN = 'its package-less row remains. That row is an older customization, and it is in effect again. To remove it too: ';
  /** crm ships X, its pair holds the customization in use (moved there by the command), and an older row is laid under no package. */
  const both = async (types: readonly string[], order: Order, more: Partial<Cell> = {}) => {
    const p = await cell({ types, order, environmentId: 'env_qa', ...more });
    await p.protocol.migratePackagelessOverlays({ actor: COMMAND });
    for (const type of types) {
      expect(await p.rows(type), type).toEqual([PAIR]);
      await p.lay(type, null, OLDER);
    }
    await p.protocol.loadMetaFromDb();
    return p;
  };

  for (const order of ORDERS) for (const [naming, more] of [['no package', {}], ['the pair', { packageId: PAIR }]] as const) {
    it(`${order} · naming ${naming}: the override goes as before, and the sentence, followed, serves crm's item again`, async () => {
      const p = await both(OVERLAY_TYPES, order);
      for (const type of OVERLAY_TYPES) {
        expect(await p.read(type), type).toBe(ENV_LABEL);
        const answer = await p.del(type, more);
        expect(answer, type).toMatchObject({ success: true, reset: true });
        expect(await p.rows(type), type).toEqual([null]);
        expect(await p.read(type), type).toBe(OLDER);
        expect(answer.message, type).toContain(`Customization overlay deleted (package=${PAIR}) — ${type}/${nameOf(type)} still carries another overlay: ${SHOWN}${await closed(p, type)} [seq=`);
      }
      // Followed: the command, then the delete naming the pair.
      await p.protocol.migratePackagelessOverlays({ actor: COMMAND });
      for (const type of OVERLAY_TYPES) {
        const last = await p.del(type, { packageId: PAIR });
        expect(last, type).toMatchObject({ success: true, reset: true });
        expect(last.message).toContain('reset to artifact default');
        expect(last.message).not.toContain('older customization');
        expect(await p.read(type), type).toBe(SHIPPED);
      }
    }, 60_000);
  }

  for (const order of ORDERS) {
    it(`a writable crm · ${order}: no command moves that row, and the delete sent once more removes it`, async () => {
      const p = await cell({ types: OVERLAY_TYPES, order, environmentId: 'env_qa', crm: 'writable' });
      for (const type of OVERLAY_TYPES) await p.lay(type, CRM, 'in use');
      await p.protocol.loadMetaFromDb();
      for (const type of OVERLAY_TYPES) {
        const answer = await p.del(type);
        expect(answer, type).toMatchObject({ success: true, reset: true });
        expect(await p.rows(type), type).toEqual([null]);
        expect(await p.read(type), type).toBe(ENV_LABEL);
        expect(answer.message, type).toContain(`${SHOWN}send this delete once more, naming no package. [seq=`);
        expect(await p.del(type), type).toMatchObject({ success: true, reset: true });
        expect(await p.rows(type), type).toEqual([]);
      }
    }, 60_000);
  }

  it('every other type written at runtime: said only where the read serves that row, and the delete sent once more then removes it', async () => {
    const types = TYPES.filter((type) => !OVERLAY_TYPES.includes(type));
    const p = await cell({ types, environmentId: 'env_qa', crm: 'writable' });
    for (const type of types) await p.lay(type, CRM, 'in use');
    await p.protocol.loadMetaFromDb();
    const said: string[] = [];
    const silent: string[] = [];
    for (const type of types) {
      const answer = await p.del(type);
      if (answer.reset !== true) { expect(answer.message, type).not.toContain('in effect again'); continue; }
      expect(await p.rows(type), type).toEqual([null]);
      const shows = await p.read(type) === ENV_LABEL;
      if (!answer.message.includes('in effect again')) { if (shows) silent.push(type); continue; }
      expect(shows, type).toBe(true);
      said.push(type);
      expect(answer.message, type).toContain(type === 'object' ? 'That row is an older version of the item, and' : 'That row is an older customization, and');
      expect(await p.del(type), type).toMatchObject({ success: true, reset: true });
      expect(await p.rows(type), type).toEqual([]);
    }
    expect(said.sort()).toEqual(['object', 'permission']);
    // The read declines these two types' row, and a hydrated copy still shows: the receipt names the row, and says no more.
    expect(silent.sort()).toEqual(['datasource', 'position']);
  }, 60_000);

  for (const order of ORDERS) for (const [naming, more] of [['no package', {}], ['the pair', { packageId: PAIR }]] as const) {
    it(`two packages ship the name (#48176) · ${order} · naming ${naming}: the sentence is said only where that row shows, and then it can be followed`, async () => {
      const p = await both(OVERLAY_TYPES, order);
      p.engine.registerApp({ id: HR, name: 'hr', version: '1.0.0', type: 'app', namespace: 'hr' } as any);
      for (const type of OVERLAY_TYPES) p.engine.registry.registerItem(type as any, bodyOf(type, 'Shipped by hr') as any, 'name' as any, HR);
      for (const type of OVERLAY_TYPES) {
        const answer = await p.del(type, more);
        const unboundStays = (await p.rows(type)).includes(null);
        const shows = unboundStays && await p.read(type) === OLDER;
        expect(answer.message.includes('in effect again'), `${type}: ${answer.message}`).toBe(answer.reset === true && shows);
        if (!answer.message.includes('send this delete once more')) continue;
        expect(await p.del(type), type).toMatchObject({ success: true, reset: true });
        expect(await p.rows(type), type).not.toContain(null);
      }
    }, 60_000);
  }

  it('a read that fails after the removal: the delete still succeeds, and the receipt says that what shows was not read', async () => {
    const p = await both(['dashboard'], 'shipped first');
    const real = p.protocol.readMetaItemFace;
    p.protocol.readMetaItemFace = async function (...args: unknown[]) {
      if ((await p.rows('dashboard')).includes(PAIR)) return real.apply(this, args);
      throw new Error('disk I/O error');
    };
    const answer = await p.del('dashboard');
    expect(answer).toMatchObject({ success: true, reset: true });
    expect(answer.message).toContain('whether it is in effect again could not be read, so open the item to see.');
    expect(answer.message).not.toContain('disk I/O');
  }, 60_000);
});

describe('[#43367] the read naming crm keeps `version: null`: the version is of the row a save naming crm writes', () => {
  it('the served row\'s version reaches nothing at crm\'s address: the save is refused, the delete removes nothing whatever it is pinned to', async () => {
    const p = await cell({ types: ['dashboard'], environmentId: 'env_qa' });
    const item = { type: 'dashboard', name: nameOf('dashboard') };
    expect((await p.protocol.getMetaItem({ ...item, packageId: CRM })).version).toBeNull();
    const { version } = await p.protocol.getMetaItem(item);
    expect(typeof version).toBe('string');

    await expect(p.protocol.saveMetaItem({ ...item, item: bodyOf('dashboard', 'edited'), packageId: CRM, parentVersion: version }))
      .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
    const unpinned = await p.del('dashboard', { packageId: CRM });
    for (const parentVersion of [version, `${version}x`]) {
      expect(await p.del('dashboard', { packageId: CRM, parentVersion })).toEqual(unpinned);
    }
    expect(await p.rows('dashboard')).toEqual([null]);
  }, 60_000);

  it('a writable crm: a save naming crm pinned to the served row\'s version is refused 409, so a read that carried it would break that save', async () => {
    const p = await cell({ types: ['dashboard'], environmentId: 'env_qa', crm: 'writable' });
    const item = { type: 'dashboard', name: nameOf('dashboard') };
    const { version } = await p.protocol.getMetaItem(item);
    const save = (parentVersion: string | null) => p.protocol.saveMetaItem({ ...item, item: bodyOf('dashboard', 'edited'), packageId: CRM, parentVersion });
    await expect(save(version)).rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
    expect(await save(null)).toMatchObject({ success: true });
  }, 60_000);
});

describe('[#43367] the REST door: DELETE /api/v1/meta/:type/:name?package=', () => {
  it('dashboard: 200, `reset: false`, and the body carries the sentence', async () => {
    const p = await cell({ types: ['dashboard'], environmentId: 'env_qa' });
    const server = { get() {}, post() {}, put() {}, delete() {}, patch() {}, use() {}, async listen() {}, async close() {} };
    const rest = new RestServer(server as any, p.protocol, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => CALLER.executionContext;
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'DELETE' && r.path === '/api/v1/meta/:type/:name')!;
    const res: any = { statusCode: 200, body: undefined };
    Object.assign(res, {
      status(c: number) { res.statusCode = c; return res; },
      json(b: unknown) { res.body = JSON.parse(JSON.stringify(b)); return res; },
      header() { return res; }, setHeader() {}, write() {}, end() {}, send() {},
    });
    const name = nameOf('dashboard');
    await (route.handler as any)({ method: 'DELETE', path: `/api/v1/meta/dashboard/${name}`, params: { type: 'dashboard', name }, query: { package: CRM }, body: {}, headers: {} }, res);

    expect({ status: res.statusCode, reset: res.body?.reset }).toEqual({ status: 200, reset: false });
    expect(res.body.message).toBe(`${nothingDeleted('dashboard', CRM).message} ${await closed(p, 'dashboard')}`);
  }, 60_000);
});
