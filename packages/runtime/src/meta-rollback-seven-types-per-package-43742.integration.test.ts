// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43742, #43918] The history, diff and rollback of a `view`, `form`,
 * `datasource`, `seed`, `translation`, `position` or `external_catalog` two
 * packages hold, and the rollback of one that was deleted.
 *
 * ## FROM (measured on `main` 8890abbb0 over this file's composition, both kernels, all seven types)
 *
 * Two packages saving one name store two rows, and no version recorded its
 * package. A history, a diff and a rollback naming no package answered across
 * both, and a rollback of one package's item to the other's version answered
 * success and wrote the other's content live. `?package=` answered `400
 * VALIDATION_ERROR`, so no request could say whose item was meant. [#43918] A
 * deleted item, rolled back, came back bound to no package, and was missing
 * from its package's list.
 *
 * ## TO (pinned here, per type)
 *
 *  - each version saved from then on records its package; naming the package,
 *    the three doors read, compare and restore that package's versions alone,
 *    and another package's answers `404 VERSION_NOT_FOUND`;
 *  - while two rows hold the name, the three doors naming no package answer
 *    `409 RESOURCE_CONFLICT` naming both, and nothing is written;
 *  - a deleted item goes back into the package its version records, named or
 *    not (the rule of #43600), and is in that package's list again;
 *  - a base package's own row, or the package-less row, beside the row of the
 *    base's `.custom` pair that declares an override of it is ONE item, not
 *    two holders: naming no package, the doors address the row the read naming
 *    none serves, the pair's, versions with no recorded package included, as
 *    before; naming the pair or the base answers the same.
 *
 * ⚠️ NOT repaired, pinned as it is: a version saved before the change names no
 * package and is not back-filled (ruling 7517889498). It is restorable while
 * one row holds the name, and nobody's while two do.
 *
 * [ADR-0150 D7] A `position`'s name has one definition per environment, so no
 * door opens a second holder. Its two-holder state is laid into the store, as a
 * database that holds one has it: the reads and the removal answer per package
 * as every type's do, and a write that keeps two is refused
 * (`422 NAMESPACE_CONFLICT`).
 *
 * ## The three conditions `PACKAGE_ADDRESSED_HISTORY_META_TYPES` states
 *
 * The describe block "what a type needs before it joins the list" measures
 * each for each of the seven types.
 *
 * The composition is the harness of
 * `meta-rollback-doc-per-package-43568.integration.test.ts`: a REAL `ObjectQL`
 * over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin`, the REAL protocol and the REAL `RestServer`'s routes
 * over it, called as the HTTP adapter calls them.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
import { RestServer } from '@objectstack/rest';
import { isPackageAddressedHistoryMetaType } from '@objectstack/spec/api';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
const BASE = 'com.qa.base';
const PAIR = `${BASE}.custom`;
const PLATFORM_PKG = 'com.objectstack.platform';
const OBJECT = 'qa_ticket';
const SYSTEM = { context: { isSystem: true } };
const LIMIT = 60_000;

type Row = Record<string, any>;
type Method = 'GET' | 'POST';

/** One type under test: the name both packages use, a body that says `text`, where it says it, and a plural URL spelling. */
interface Case { name: string; body: (text: string) => Row; text: (body: Row) => unknown; plural: string; /** The top-level key a diff reports. */ key: string; /** Opens an environment overlay, so a package's row beside a shipper is not sealed. */ overlay?: true }
const labelled = (name: string, plural: string, rest: Row): Case => ({ name, plural, key: 'label', body: (text) => ({ name, label: text, ...rest }), text: (body) => body.label });
const CASES: Record<string, Case> = {
  view: {
    ...labelled(`${OBJECT}.shared`, 'views', {
      object: OBJECT, viewKind: 'list', config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } },
    }),
    overlay: true,
  },
  form: labelled(`${OBJECT}.entry`, 'forms', { object: OBJECT, sections: [{ fields: ['name'] }] }),
  datasource: labelled('shared_db', 'datasources', { driver: 'sqlite', config: { filename: 'shared.db' } }),
  seed: {
    name: 'shared_seed', plural: 'seeds', key: 'records',
    body: (text) => ({ object: OBJECT, externalId: 'name', records: [{ name: text }] }), text: (body) => body.records[0].name,
  },
  translation: { ...labelled('shared_zh', 'translations', { locale: 'zh-CN', objects: {} }), overlay: true },
  position: labelled('shared_clerk', 'positions', {}),
  external_catalog: {
    name: 'shared_catalog', plural: 'externalCatalogs', key: 'tables',
    body: (text) => ({ name: 'shared_catalog', datasource: 'shared_db', snapshotAt: '2026-01-01T00:00:00.000Z', tables: [{ remoteName: text, columns: [] }] }),
    text: (body) => body.tables[0].remoteName,
  },
};
const TYPES = Object.keys(CASES);
/** [ADR-0150 D7] A name of this type has one definition: a write that keeps two is refused. */
const hasOneDefinition = (type: string): boolean => type === 'position';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const envSnapshot = { OS_HOME: process.env.OS_HOME };
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-43742-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  if (envSnapshot.OS_HOME === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = envSnapshot.OS_HOME;
  rmSync(home, { recursive: true, force: true });
});

let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warnSpy.mockRestore(); });

const parsed = (value: unknown): Row => (typeof value === 'string' ? JSON.parse(value) : value) as Row;

/**
 * One process with crm and hr installed, addressing the one item of `type`
 * both can hold. `environmentId` binds the protocol to an environment, as a
 * per-environment kernel does.
 */
async function boot(type: string, environmentId: string | undefined) {
  const { name, body, text } = CASES[type]!;
  const dir = mkdtempSync(join(tmpdir(), 'os-43742-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: join(dir, 'data.sqlite') },
    useNullAsDefault: true,
  });
  const ticket = { name: OBJECT, label: 'Ticket', fields: { name: { name: 'name', label: 'Name', type: 'text' } } };
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject, ticket] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const o of objects) engine.registry.registerObject(o, PLATFORM_PKG);

  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (service: string) => services.get(service),
    registerService: (service: string, value: unknown) => { services.set(service, value); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => services as any, environmentId, 'package-author');
  services.set('protocol', protocol);
  for (const [id, namespace] of [[CRM, 'crm'], [HR, 'hr']] as const) {
    await protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } });
  }

  const server = { get() {}, post() {}, put() {}, delete() {}, patch() {}, use() {}, async listen() {}, async close() {} };
  const rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({
    userId: 'u_admin', isSystem: false, positions: [], permissions: [],
    systemPermissions: ['manage_metadata', 'studio.access', 'setup.access', 'manage_platform_settings'],
  });
  rest.registerRoutes();

  const find = async (object: string, where: Row): Promise<Row[]> => (await (engine as any).find(object, { where, ...SYSTEM })) as Row[];
  return {
    engine,
    protocol,
    /** Saves the item into the package; `extra` adds to the save request. */
    save: (packageId: string, content: string, extra: Row = {}) => protocol.saveMetaItem({ type, name, item: body(content), packageId, ...extra }),
    remove: (packageId: string) => protocol.deleteMetaItem({ type, name, packageId }),
    /** The environment's own row, or `packageId`'s, laid straight into the store: the save door opens none. */
    lay: (content: string, packageId: string | null = null, version = 1) => {
      const now = new Date().toISOString();
      return (engine as any).insert('sys_metadata', {
        id: `seed_${packageId ?? 'environment'}`, type, name, package_id: packageId, state: 'active',
        metadata: JSON.stringify(body(content)), checksum: hashSpec(body(content), type), version, created_at: now, updated_at: now,
      }, SYSTEM);
    },
    /** A version of the item as the store records it: `packageId` the package it names, `null` for one saved before this change. */
    laidVersion: (version: number, content: string, packageId: string | null) => (engine as any).insert('sys_metadata_history', {
      id: `seed_version_${version}`, event_seq: version, type, name, version, operation_type: 'update', package_id: packageId,
      metadata: JSON.stringify(body(content)), checksum: hashSpec(body(content), type), recorded_at: new Date().toISOString(),
    }, SYSTEM),
    /** The read-only base package, which ships the item, and its `.custom` pair. */
    async installBase() {
      (engine as any).registerApp({ id: BASE, name: 'qa', version: '1.0.0', type: 'app', namespace: 'qa' });
      engine.registry.registerItem(type as any, { ...body('shipped'), name } as any, 'name' as any, BASE);
      await protocol.ensureCustomizationPackage({ basePackageId: BASE });
    },
    /** Saves the pair's declared override of the base's item. */
    override: (content: string) => protocol.saveMetaItem({
      type, name, item: { ...body(content), overrides: { package: BASE, basedOn: '1.0.0' } }, packageId: PAIR,
    }),
    /** crm's item registered in code. */
    ship: () => engine.registry.registerItem(type as any, { ...body('shipped'), name } as any, 'name' as any, CRM),
    /** A `/meta/TYPE/NAME` door of the real `RestServer`; `answer` is its status, its code and its body. */
    async door(method: Method, tail: '' | '/history' | '/diff' | '/rollback', query: Row = {}, payload: Row = {}, spelling = type, item = name) {
      const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/meta/:type/:name${tail}`)!;
      const res: any = { statusCode: 200, body: undefined };
      Object.assign(res, {
        status(c: number) { res.statusCode = c; return res; },
        json(b: unknown) { res.body = JSON.parse(JSON.stringify(b)); return res; },
        header() { return res; }, setHeader() {}, write() {}, end() {}, send() {},
      });
      await (route.handler as any)({
        method, path: `/api/v1/meta/${spelling}/${item}${tail}`, params: { type: spelling, name: item }, query, body: payload, headers: {},
      }, res);
      return { status: res.statusCode as number, code: res.body?.code as string | undefined, body: res.body };
    },
    /** `PACKAGE:STATE:TEXT` of every stored row of the item. */
    rowsOf: async () => (await find('sys_metadata', { type, name })).map((r) => `${r.package_id ?? ''}:${r.state}:${text(parsed(r.metadata))}`).sort(),
    /** `VERSION:PACKAGE` of every recorded version of the item. */
    recorded: async () => (await find('sys_metadata_history', { type, name })).sort((a, b) => a.version - b.version).map((r) => `${r.version}:${r.package_id ?? null}`),
    /** The versions as a build before this change recorded them. */
    unattribute: () => (engine as any).update('sys_metadata_history', { package_id: null }, { where: { type, name }, multi: true, ...SYSTEM }),
    /** The texts of the items of the type hr's list holds. */
    hrsList: async () => ((await protocol.getMetaItems({ type, packageId: HR })).items as Row[]).filter((i) => i._packageId === HR).map(text),
  };
}
type Booted = Awaited<ReturnType<typeof boot>>;
type Answer = Awaited<ReturnType<Booted['door']>>;

/** The history as the console's History page reads it: `?package=` the package the item is opened under. */
const consoleHistory = async (p: Booted, packageId: string): Promise<number[]> => {
  const answer = await p.door('GET', '/history', { limit: '100', package: packageId });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.events.map((event: Row) => event.version);
};
const rollback = (p: Booted, toVersion: number, packageId?: string) =>
  p.door('POST', '/rollback', packageId ? { package: packageId } : {}, { toVersion });

const expectOk = (answer: Answer) => expect(answer.status, JSON.stringify(answer.body)).toBe(200);
function expectRefused(answer: Answer, code: string, status: number) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer.body)).toEqual({ code, status });
}
/** The refusal naming both holders. */
function expectRefusedNamingBoth(answer: Answer) {
  expectRefused(answer, 'RESOURCE_CONFLICT', 409);
  expect(answer.body.details.candidates.map((c: Row) => c.packageId ?? c.kind).sort()).toEqual([CRM, HR]);
}
/** The refusal of a write that keeps two definitions of one name. */
const expectSecondRefused = (answer: Answer) => expectRefused(answer, 'NAMESPACE_CONFLICT', 422);
/** Nothing at that version for the package. */
const expectNotFound = (answer: Answer) => expectRefused(answer, 'VERSION_NOT_FOUND', 404);

const BOTH = [`${CRM}:active:crm v2`, `${HR}:active:hr v2`];
/** crm saves the item twice (versions 1 and 2), then hr does (3 and 4). */
async function bothHold(type: string, environmentId: string | undefined): Promise<Booted> {
  const p = await boot(type, environmentId);
  for (const text of ['crm v1', 'crm v2']) await p.save(CRM, text);
  if (hasOneDefinition(type)) {
    await expect(p.save(HR, 'hr v1')).rejects.toMatchObject({ code: 'NAMESPACE_CONFLICT', status: 422 });
    for (const [version, text] of [[3, 'hr v1'], [4, 'hr v2']] as const) await p.laidVersion(version, text, HR);
    await p.lay('hr v2', HR, 4);
  } else for (const text of ['hr v1', 'hr v2']) await p.save(HR, text);
  expect(await p.rowsOf()).toEqual(BOTH);
  return p;
}
/** hr alone saves the item twice, then deletes it. */
async function hrsDeleted(type: string, environmentId: string | undefined): Promise<Booted> {
  const p = await boot(type, environmentId);
  for (const text of ['hr v1', 'hr v2']) await p.save(HR, text);
  await p.remove(HR);
  expect(await p.rowsOf()).toEqual([]);
  return p;
}

const KERNELS: ReadonlyArray<readonly [string, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

for (const type of TYPES) for (const [kernel, environmentId] of KERNELS) {
  describe(`the history, diff and rollback of a ${type} (#43742) · ${kernel}`, () => {
    it('two packages hold it: a request naming no package is refused naming both, nothing written; each package reads, compares and restores its own', async () => {
      const p = await bothHold(type, environmentId);
      const recorded = await p.recorded();

      expectRefusedNamingBoth(await p.door('GET', '/history'));
      expectRefusedNamingBoth(await p.door('GET', '/diff'));
      expectRefusedNamingBoth(await p.door('GET', '/diff', { from: '1', to: '3' }));
      for (const toVersion of [1, 3]) expectRefusedNamingBoth(await rollback(p, toVersion));
      // Another package's version is not found, whichever side asks.
      expectNotFound(await rollback(p, 3, CRM));
      expectNotFound(await rollback(p, 1, HR));
      expectNotFound(await p.door('GET', '/diff', { from: '1', to: '3', package: CRM }));
      expect(await p.rowsOf()).toEqual(BOTH);
      expect(await p.recorded()).toEqual(recorded);

      expect(await consoleHistory(p, CRM)).toEqual([1, 2]);
      expect(await consoleHistory(p, HR)).toEqual([3, 4]);
      const { key } = CASES[type]!;
      for (const [packageId, holder] of [[CRM, 'crm'], [HR, 'hr']] as const) {
        const changed = (await p.door('GET', '/diff', { package: packageId })).body.changed as Row[];
        const entry = changed.find((c) => c.path === key);
        expect([JSON.stringify(entry?.from), JSON.stringify(entry?.to)]).toEqual([expect.stringContaining(`${holder} v1`), expect.stringContaining(`${holder} v2`)]);
      }
      if (hasOneDefinition(type)) {
        expectSecondRefused(await rollback(p, 3, HR));
        expectSecondRefused(await rollback(p, 1, CRM));
        expect(await p.rowsOf()).toEqual(BOTH);
        return;
      }
      expectOk(await rollback(p, 3, HR));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`, `${HR}:active:hr v1`]);
      expectOk(await rollback(p, 1, CRM));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v1`, `${HR}:active:hr v1`]);
    }, LIMIT);

    it('one of the two is deleted: a rollback of the other to its version is refused as not found, named or not, and writes nothing', async () => {
      const p = await bothHold(type, environmentId);
      await p.remove(HR);
      const recorded = await p.recorded();
      expect(recorded).toEqual([`1:${CRM}`, `2:${CRM}`, `3:${HR}`, `4:${HR}`, `5:${HR}`]);
      for (const toVersion of [3, 4]) for (const packageId of [CRM, undefined]) expectNotFound(await rollback(p, toVersion, packageId));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`]);
      expect(await p.recorded()).toEqual(recorded);
      expect(await consoleHistory(p, CRM)).toEqual([1, 2]);
      expectOk(await rollback(p, 1));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v1`]);
    }, LIMIT);

    it('one package holds it: history, diff and rollback naming no package as before, versions with no recorded package included', async () => {
      const p = await boot(type, environmentId);
      for (const text of ['crm v1', 'crm v2']) await p.save(CRM, text);
      await p.unattribute();
      await p.save(CRM, 'crm v3');
      expect(await p.recorded()).toEqual(['1:null', '2:null', `3:${CRM}`]);
      expect((await p.door('GET', '/history')).body.events.map((event: Row) => event.version)).toEqual([1, 2, 3]);
      expect(await consoleHistory(p, CRM)).toEqual([1, 2, 3]);
      expectOk(await p.door('GET', '/diff', { from: '1', to: '3' }));
      expectOk(await rollback(p, 1));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v1`]);
      expectOk(await rollback(p, 2, CRM));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`]);
    }, LIMIT);

    // ⚠️ The limit of this change, stated so nobody reads old data as repaired.
    it('versions saved before this change name no package: nobody\'s while two rows hold the name, the remaining row\'s own once one is deleted', async () => {
      const p = await bothHold(type, environmentId);
      await p.unattribute();
      for (const packageId of [CRM, HR]) {
        expect(await consoleHistory(p, packageId)).toEqual([]);
        expectNotFound(await rollback(p, 1, packageId));
      }
      expect(await p.rowsOf()).toEqual(BOTH);
      await p.remove(HR);
      expect(await consoleHistory(p, CRM)).toEqual([1, 2, 3, 4]);
      expectOk(await rollback(p, 3, CRM));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:hr v1`]);
    }, LIMIT);

    it.each([['naming no package', undefined], ['naming hr', HR]] as const)('[#43918] hr\'s is deleted: a rollback %s puts it back into hr, whose list holds it again', async (_how, packageId) => {
      const p = await hrsDeleted(type, environmentId);
      expectNotFound(await rollback(p, 1, CRM));
      expectOk(await rollback(p, 1, packageId));
      expect(await p.rowsOf()).toEqual([`${HR}:active:hr v1`]);
      expect((await p.recorded()).at(-1)).toBe(`4:${HR}`);
      expect(await p.hrsList()).toEqual(['hr v1']);
    }, LIMIT);

    it('[#43918] a deleted item whose versions name no package is restored into none, as before', async () => {
      const p = await hrsDeleted(type, environmentId);
      await p.unattribute();
      expectOk(await rollback(p, 1));
      expect(await p.rowsOf()).toEqual([':active:hr v1']);
    }, LIMIT);

    it('a name only a disabled package holds: the history naming no package answers as before', async () => {
      const p = await boot(type, environmentId);
      await p.save(HR, 'hr v1');
      p.engine.registry.disablePackage(HR);
      expect((await p.protocol.historyMetaItem({ type, name: CASES[type]!.name })).events).toHaveLength(1);
    }, LIMIT);
  });

  describe(`what a type needs before it joins the list, measured for ${type} · ${kernel}`, () => {
    it('one stored row per package for a name, and every /meta write door names the package: the save, the draft, the publish, the delete and the rollback', async () => {
      const p = await bothHold(type, environmentId);
      if (hasOneDefinition(type)) {
        await expect(p.save(HR, 'hr draft', { mode: 'draft' })).rejects.toMatchObject({ code: 'NAMESPACE_CONFLICT', status: 422 });
        expectSecondRefused(await rollback(p, 3, HR));
        expect(await p.rowsOf()).toEqual(BOTH);
        await p.remove(HR);
        // One definition is left, and each door names its package.
        await p.save(CRM, 'crm draft', { mode: 'draft' });
        await p.protocol.publishMetaItem({ type, name: CASES[type]!.name, packageId: CRM });
        expect(await p.rowsOf()).toEqual([`${CRM}:active:crm draft`]);
        expectOk(await rollback(p, 1, CRM));
        expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v1`]);
        expect((await p.recorded()).slice(4).map((entry) => entry.slice(entry.indexOf(':') + 1))).toEqual([HR, CRM, CRM, CRM]);
        return;
      }
      await p.save(HR, 'hr draft', { mode: 'draft' });
      expect(await p.rowsOf()).toEqual([...BOTH, `${HR}:draft:hr draft`].sort());
      await p.protocol.publishMetaItem({ type, name: CASES[type]!.name, packageId: HR });
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`, `${HR}:active:hr draft`]);
      expectOk(await rollback(p, 3, HR));
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`, `${HR}:active:hr v1`]);
      await p.remove(HR);
      expect(await p.rowsOf()).toEqual([`${CRM}:active:crm v2`]);
      // Each of those writes recorded its package.
      expect((await p.recorded()).slice(4).map((entry) => entry.slice(entry.indexOf(':') + 1))).toEqual([HR, HR, HR, HR]);
    }, LIMIT);

    it('a read naming a package answers that package\'s item, and any URL spelling of the type reads its history', async () => {
      const p = await bothHold(type, environmentId);
      for (const [packageId, text] of [[CRM, 'crm v2'], [HR, 'hr v2']] as const) {
        const answer = await p.door('GET', '', { package: packageId });
        expect({ packageId: answer.body.packageId, text: CASES[type]!.text(answer.body.item) }, JSON.stringify(answer.body)).toEqual({ packageId, text });
      }
      const plural = await p.door('GET', '/history', { package: HR }, {}, CASES[type]!.plural);
      expect(plural.body.events?.map((event: Row) => event.version), JSON.stringify(plural.body)).toEqual([3, 4]);
    }, LIMIT);

    it('a package\'s row beside the environment\'s own is two holders: refused, and the package named reads its own version', async () => {
      const p = await boot(type, environmentId);
      await p.lay('environment');
      if (hasOneDefinition(type)) {
        await expect(p.save(HR, 'hr v1')).rejects.toMatchObject({ code: 'NAMESPACE_CONFLICT', status: 422 });
        await p.laidVersion(1, 'hr v1', HR);
        await p.lay('hr v1', HR);
      } else await p.save(HR, 'hr v1');
      expect(await p.rowsOf()).toEqual([':active:environment', `${HR}:active:hr v1`]);
      expectRefused(await p.door('GET', '/history'), 'RESOURCE_CONFLICT', 409);
      expect(await consoleHistory(p, HR)).toEqual([1]);
    }, LIMIT);

    it('beside an item crm ships in code: hr\'s version is never written over crm\'s, and a sealed type refuses the rollback', async () => {
      const p = await boot(type, environmentId);
      for (const text of ['hr v1', 'hr v2']) await p.save(HR, text);
      // A position name has one holder in code, so a registry that already took hr's row refuses crm's (#43742 changes nothing here).
      if (type === 'position' && environmentId === undefined) {
        expect(() => p.ship()).toThrow(expect.objectContaining({ code: 'NAMESPACE_CONFLICT', status: 422 }));
        return;
      }
      p.ship();
      expectNotFound(await rollback(p, 1, CRM));
      for (const packageId of [undefined, HR]) {
        const answer = await rollback(p, 1, packageId);
        if (CASES[type]!.overlay) expectOk(answer);
        else expectRefused(answer, 'NOT_OVERRIDABLE', 403);
      }
      expect(await p.rowsOf()).toEqual([`${HR}:active:${CASES[type]!.overlay ? 'hr v1' : 'hr v2'}`]);
    }, LIMIT);
  });
}

/** How a request says whose item it means, in the state below: not at all, by the pair, by the base. */
const NAMED: ReadonlyArray<readonly [string, string | undefined]> = [['no package', undefined], ['the pair', PAIR], ['the base', BASE]];
/**
 * `beside`'s row and its version 1, both from an earlier release, then the
 * pair's declared override saved twice by that release (versions 2 and 3, no
 * package recorded) and once by this one (version 4).
 */
async function overrideBeside(type: string, environmentId: string | undefined, beside: string | null): Promise<Booted> {
  const p = await boot(type, environmentId);
  await p.installBase();
  await p.lay('other', beside);
  await p.laidVersion(1, 'other', null);
  for (const text of ['pair v1', 'pair v2']) await p.override(text);
  await p.unattribute();
  await p.override('pair v3');
  expect(await p.recorded()).toEqual(['1:null', '2:null', '3:null', `4:${PAIR}`]);
  return p;
}
const STANDING: ReadonlyArray<readonly [string, string | null]> = [['the base\'s own row', BASE], ['the package-less row', null]];

for (const type of ['view', 'form']) for (const [kernel, environmentId] of KERNELS) {
  describe(`a ${type}'s declared override beside what it overrides is one item (#43742) · ${kernel}`, () => {
    it.each(STANDING)('beside %s: naming no package, the pair and the base answer the same: the pair\'s row, its older versions included', async (_row, beside) => {
      const p = await overrideBeside(type, environmentId, beside);
      const rows = (pair: string) => [`${beside ?? ''}:active:other`, `${PAIR}:active:${pair}`].sort();
      expect(await p.rowsOf()).toEqual(rows('pair v3'));
      expect(CASES[type]!.text((await p.door('GET', '')).body.item)).toBe('pair v3');

      for (const [, packageId] of NAMED) {
        const query = packageId ? { package: packageId } : {};
        const history = await p.door('GET', '/history', query);
        expect(history.body.events?.map((event: Row) => event.version), JSON.stringify(history.body)).toEqual([1, 2, 3, 4]);
        const diff = await p.door('GET', '/diff', query);
        expect({ from: diff.body.fromVersion, to: diff.body.toVersion, changed: diff.body.changed }, JSON.stringify(diff.body))
          .toEqual({ from: 3, to: 4, changed: [{ path: 'label', from: 'pair v2', to: 'pair v3' }] });
      }
      for (const [, packageId] of NAMED) for (const [toVersion, text] of [[2, 'pair v1'], [3, 'pair v2']] as const) {
        expectOk(await rollback(p, toVersion, packageId));
        expect(await p.rowsOf()).toEqual(rows(text));
      }
      // The other row's version declares no override, so it is not written into the pair's row.
      const recorded = await p.recorded();
      for (const [, packageId] of NAMED) expectRefused(await rollback(p, 1, packageId), 'NOT_OVERRIDABLE', 403);
      expect(await p.rowsOf()).toEqual(rows('pair v2'));
      expect(await p.recorded()).toEqual(recorded);
    }, LIMIT);

    it('beside both rows: one item still', async () => {
      const p = await overrideBeside(type, environmentId, BASE);
      await p.lay('environment');
      for (const [, packageId] of NAMED) expectOk(await rollback(p, 2, packageId));
      expect(await p.rowsOf()).toEqual([':active:environment', `${PAIR}:active:pair v1`, `${BASE}:active:other`]);
    }, LIMIT);

    it('a version another package saved is not found, however the item is named', async () => {
      const p = await overrideBeside(type, environmentId, BASE);
      await p.laidVersion(5, 'hr v1', HR);
      for (const [, packageId] of NAMED) {
        const query = packageId ? { package: packageId } : {};
        expectNotFound(await rollback(p, 5, packageId));
        expectNotFound(await p.door('GET', '/diff', { ...query, from: '5', to: '4' }));
        expect((await p.door('GET', '/history', query)).body.events.map((event: Row) => event.version)).toEqual([1, 2, 3, 4]);
      }
      expect(await p.rowsOf()).toEqual([`${PAIR}:active:pair v3`, `${BASE}:active:other`]);
    }, LIMIT);

    it('a third holder: naming no package is refused naming every holder, nothing written', async () => {
      const p = await overrideBeside(type, environmentId, BASE);
      await p.lay('hr v1', HR);
      const [rows, recorded] = [await p.rowsOf(), await p.recorded()];
      for (const answer of [await p.door('GET', '/history'), await p.door('GET', '/diff'), await rollback(p, 2)]) {
        expectRefused(answer, 'RESOURCE_CONFLICT', 409);
        expect(answer.body.details.candidates.map((c: Row) => c.packageId)).toEqual([BASE, PAIR, HR]);
      }
      expect(await p.rowsOf()).toEqual(rows);
      expect(await p.recorded()).toEqual(recorded);
    }, LIMIT);
  });
}

describe('what these doors address by package (#43742)', () => {
  it('every type here is on the list the doors and the console read', () => {
    expect(TYPES.filter((type) => !isPackageAddressedHistoryMetaType(type))).toEqual([]);
  });

  it.each(KERNELS)('view · %s: the name a stored container expands reads the container\'s versions of the package named', async (_kernel, environmentId) => {
    const p = await boot('view', environmentId);
    const container = (label: string): Row => ({
      name: 'qa_board', object: OBJECT, listViews: { open: { label, type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } },
    });
    for (const [packageId, label] of [[CRM, 'crm v1'], [CRM, 'crm v2'], [HR, 'hr v1'], [HR, 'hr v2']] as const) {
      await p.protocol.saveMetaItem({ type: 'view', name: 'qa_board', item: container(label), packageId });
    }
    const expanded = `${OBJECT}.qa_board.open`;
    const history = (query: Row) => p.door('GET', '/history', query, {}, 'view', expanded);
    expectRefusedNamingBoth(await history({}));
    for (const [packageId, versions] of [[CRM, [1, 2]], [HR, [3, 4]]] as const) {
      const answer = await history({ package: packageId });
      expect(answer.body.events?.map((event: Row) => [event.ref.name, event.version]), JSON.stringify(answer.body)).toEqual(versions.map((version) => ['qa_board', version]));
    }
  }, LIMIT);

  it('CONTROL: a type outside the list still answers 400 to `?package=` at every door', async () => {
    const p = await boot('view', 'env_qa');
    for (const answer of [
      await p.door('GET', '/history', { package: CRM }, {}, 'capability', 'qa_cap'),
      await p.door('GET', '/diff', { package: CRM }, {}, 'capability', 'qa_cap'),
      await p.door('POST', '/rollback', { package: CRM }, { toVersion: 1 }, 'capability', 'qa_cap'),
    ]) expectRefused(answer, 'VALIDATION_ERROR', 400);
  }, LIMIT);
});
