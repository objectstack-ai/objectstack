// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43568] The history, diff and rollback of a `doc` two packages hold.
 *
 * Duplicating a package copies its docs under their own names, so the original
 * and the copy each hold a row of one name. A doc's versions are numbered per
 * name across those rows.
 *
 * ## FROM (measured on PR #43178's head c937231da over this file's composition)
 *
 * `doc` was in neither list of types the history doors address by package, so
 * a version recorded no package. The original's history listed the copy's
 * versions, its deletion included, and a rollback of the original to one of
 * them answered success and wrote the copy's text live. `?package=` answered
 * `400 VALIDATION_ERROR`, so no request could say whose doc was meant.
 *
 * ## TO (pinned here)
 *
 *  - each version saved from then on records its package; a history naming the
 *    package, as the console's History page reads it, lists that package's own,
 *    and a rollback to another package's answers `404 VERSION_NOT_FOUND`;
 *  - while two rows hold the name, the three doors naming no package answer
 *    `409 RESOURCE_CONFLICT` naming both, and nothing is written.
 *
 * ⚠️ NOT repaired, pinned as it is: a version saved before the change names no
 * package and is not back-filled (ruling 7517889498). While one row holds the
 * name it counts as that row's own, so an old version of a copy deleted since
 * is still listed in the original's history and still restorable into it.
 *
 * ## The three conditions `PACKAGE_ADDRESSED_HISTORY_META_TYPES` states
 *
 * The describe block "what a type needs before it joins the list" measures
 * each for `doc`.
 *
 * The composition is the harness of
 * `meta-rollback-packageless-own-item-42948.integration.test.ts`: a REAL
 * `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin` and the REAL protocol, and here the REAL `RestServer`'s
 * routes over it, called as the HTTP adapter calls them.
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
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';

const ORIGINAL = 'com.qa.handbook';
const COPY = 'com.qa.manual';
const PLATFORM_PKG = 'com.objectstack.platform';
const DOC = 'guide';
const SYSTEM = { context: { isSystem: true } };
const LIMIT = 60_000;

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const envSnapshot = { OS_HOME: process.env.OS_HOME };
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-43568-home-'));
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

type Row = Record<string, any>;
type Method = 'GET' | 'POST';

/** One process; `environmentId` binds the protocol to an environment, as a per-environment kernel does. */
async function boot(environmentId: string | undefined) {
  const dir = mkdtempSync(join(tmpdir(), 'os-43568-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: join(dir, 'data.sqlite') },
    useNullAsDefault: true,
  });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const o of objects) engine.registry.registerObject(o, PLATFORM_PKG);

  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => services as any, environmentId, 'package-author');
  services.set('protocol', protocol);

  const server = { get() {}, post() {}, put() {}, delete() {}, patch() {}, use() {}, async listen() {}, async close() {} };
  const rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({
    userId: 'u_admin', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access'],
  });
  rest.registerRoutes();

  const rows = async (): Promise<Row[]> => (await (engine as any).find('sys_metadata', { where: { name: DOC }, ...SYSTEM })) as Row[];
  const versions = async (): Promise<Row[]> => (await (engine as any).find('sys_metadata_history', { where: { name: DOC }, ...SYSTEM })) as Row[];
  return {
    engine,
    protocol,
    install: (id: string, namespace: string) => protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } }),
    save: (packageId: string, text: string) => protocol.saveMetaItem({ type: 'doc', name: DOC, item: body(text), packageId }),
    /** A `/meta/doc/guide` door of the real `RestServer`; `answer` is its status, its code and its body. */
    async door(method: Method, tail: '' | '/history' | '/diff' | '/rollback', query: Row = {}, payload: Row = {}, type = 'doc') {
      const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/meta/:type/:name${tail}`)!;
      const res: any = { statusCode: 200, body: undefined };
      Object.assign(res, {
        status(c: number) { res.statusCode = c; return res; },
        json(b: unknown) { res.body = JSON.parse(JSON.stringify(b)); return res; },
        header() { return res; }, setHeader() {}, write() {}, end() {}, send() {},
      });
      await (route.handler as any)({
        method, path: `/api/v1/meta/${type}/${DOC}${tail}`, params: { type, name: DOC }, query, body: payload, headers: {},
      }, res);
      return { status: res.statusCode as number, code: res.body?.code as string | undefined, body: res.body };
    },
    /** `PACKAGE:STATE:TEXT` of every stored row of the doc. */
    rowsOf: async () => (await rows()).map((r) => `${r.package_id ?? ''}:${r.state}:${parsed(r.metadata).content}`).sort(),
    /** `VERSION:PACKAGE` of every recorded version of the doc. */
    recorded: async () => (await versions()).sort((a, b) => a.version - b.version).map((r) => `${r.version}:${r.package_id ?? null}`),
    /** The versions as a build before this change recorded them. */
    unattribute: () => (engine as any).update('sys_metadata_history', { package_id: null }, { where: { name: DOC }, multi: true, ...SYSTEM }),
  };
}

const parsed = (value: unknown): Row => (typeof value === 'string' ? JSON.parse(value) : value) as Row;
const body = (text: string): Row => ({ name: DOC, label: text, content: text });
type Booted = Awaited<ReturnType<typeof boot>>;

/** The history as the console's History page reads it: `?package=` the package the doc is opened under. */
const consoleHistory = async (p: Booted, packageId: string): Promise<number[]> => {
  const answer = await p.door('GET', '/history', { limit: '100', package: packageId });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.events.map((event: Row) => event.version);
};
const rollback = (p: Booted, toVersion: number, packageId?: string) =>
  p.door('POST', '/rollback', packageId ? { package: packageId } : {}, { toVersion });

/** The refusal naming both holders. */
function expectRefusedNamingBoth(answer: { status: number; code?: string; body: Row }) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer.body)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.body.details.candidates.map((c: Row) => c.packageId ?? c.kind).sort()).toEqual([ORIGINAL, COPY]);
}
/** Nothing at that version for the package. */
function expectNotFound(answer: { status: number; code?: string; body: Row }) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer.body)).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
}

/** The original saves its doc twice (versions 1 and 2) and is duplicated (3); the copy's doc is edited twice (4 and 5). */
async function duplicated(environmentId: string | undefined): Promise<Booted> {
  const p = await boot(environmentId);
  await p.install(ORIGINAL, 'handbook');
  await p.save(ORIGINAL, 'original v1');
  await p.save(ORIGINAL, 'original v2');
  const copied = await p.protocol.duplicatePackage({ sourcePackageId: ORIGINAL, targetPackageId: COPY, targetNamespace: 'manual' });
  expect({ copied: copied.copied, failed: copied.failed }).toEqual({ copied: [{ type: 'doc', name: DOC }], failed: [] });
  await p.save(COPY, 'copy v1');
  await p.save(COPY, 'copy v2');
  expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy v2`]);
  return p;
}
const deleteCopysDoc = (p: Booted) => p.protocol.deleteMetaItem({ type: 'doc', name: DOC, packageId: COPY });

const KERNELS: ReadonlyArray<readonly [string, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

for (const [kernel, environmentId] of KERNELS) {
  describe(`the history, diff and rollback of a doc two packages hold (#43568) · ${kernel}`, () => {
    it.each([
      ['its doc is deleted', deleteCopysDoc],
      ['the package is uninstalled', (p: Booted) => p.protocol.deletePackage({ packageId: COPY })],
    ] as const)('the copy is gone (%s): the original\'s history lists its own versions, and a rollback to one of the copy\'s is refused as not found, nothing written', async (_how, remove) => {
      const p = await duplicated(environmentId);
      await remove(p);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`]);
      const recorded = await p.recorded();
      expect(recorded).toEqual([`1:${ORIGINAL}`, `2:${ORIGINAL}`, `3:${COPY}`, `4:${COPY}`, `5:${COPY}`, `6:${COPY}`]);

      expect(await consoleHistory(p, ORIGINAL)).toEqual([1, 2]);
      for (const toVersion of [3, 4, 5]) {
        expectNotFound(await rollback(p, toVersion, ORIGINAL));
        // Named bare, the one stored row is the original's: the same answer.
        expectNotFound(await rollback(p, toVersion));
      }
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`]);
      expect(await p.recorded()).toEqual(recorded);

      const own = await rollback(p, 1, ORIGINAL);
      expect(own.status, JSON.stringify(own.body)).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v1`]);
      expect(await consoleHistory(p, ORIGINAL)).toEqual([1, 2, 7]);
    }, LIMIT);

    it('both hold it: a request naming no package is refused naming both, nothing written; each package reads, compares and restores its own', async () => {
      const p = await duplicated(environmentId);
      const rows = await p.rowsOf();
      const recorded = await p.recorded();

      expectRefusedNamingBoth(await p.door('GET', '/history'));
      expectRefusedNamingBoth(await p.door('GET', '/diff'));
      expectRefusedNamingBoth(await p.door('GET', '/diff', { from: '1', to: '4' }));
      for (const toVersion of [1, 4]) expectRefusedNamingBoth(await rollback(p, toVersion));
      // …and in process, for a caller that is not a door.
      for (const verb of [
        () => p.protocol.historyMetaItem({ type: 'doc', name: DOC }),
        () => p.protocol.diffMetaItem({ type: 'doc', name: DOC }),
        () => p.protocol.rollbackMetaItem({ type: 'doc', name: DOC, toVersion: 1 }),
      ]) await expect(verb()).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
      expect(await consoleHistory(p, ORIGINAL)).toEqual([1, 2]);
      expect(await consoleHistory(p, COPY)).toEqual([3, 4, 5]);
      // Another package's version is not found, whichever side asks.
      expectNotFound(await rollback(p, 4, ORIGINAL));
      expectNotFound(await rollback(p, 1, COPY));
      expectNotFound(await p.door('GET', '/diff', { from: '1', to: '4', package: ORIGINAL }));
      expect(await p.rowsOf()).toEqual(rows);
      expect(await p.recorded()).toEqual(recorded);

      const content = (answer: { body: Row }) => answer.body.changed.find((c: Row) => c.path === 'content');
      expect(content(await p.door('GET', '/diff', { package: ORIGINAL }))).toMatchObject({ from: 'original v1', to: 'original v2' });
      expect(content(await p.door('GET', '/diff', { package: COPY }))).toMatchObject({ from: 'copy v1', to: 'copy v2' });
      expect((await rollback(p, 4, COPY)).status).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy v1`]);
      expect((await rollback(p, 1, ORIGINAL)).status).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v1`, `${COPY}:active:copy v1`]);
    }, LIMIT);

    it('one package holds it, never copied: history, diff and rollback as before, versions with no recorded package included', async () => {
      const p = await boot(environmentId);
      await p.install(ORIGINAL, 'handbook');
      await p.save(ORIGINAL, 'original v1');
      await p.save(ORIGINAL, 'original v2');
      await p.unattribute();
      await p.save(ORIGINAL, 'original v3');
      expect(await p.recorded()).toEqual(['1:null', '2:null', `3:${ORIGINAL}`]);

      const bare = await p.door('GET', '/history');
      expect(bare.body.events.map((event: Row) => event.version)).toEqual([1, 2, 3]);
      expect(await consoleHistory(p, ORIGINAL)).toEqual([1, 2, 3]);
      expect((await p.door('GET', '/diff', { from: '1', to: '3' })).status).toBe(200);
      expect((await rollback(p, 1)).status).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v1`]);
      expect((await rollback(p, 2, ORIGINAL)).status).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`]);
    }, LIMIT);

    // ⚠️ The limit of this change, stated so nobody reads old data as repaired.
    it('versions saved before this change name no package: a deleted copy\'s still count as the original\'s own, and are nobody\'s while two rows hold the name', async () => {
      const p = await duplicated(environmentId);
      await p.unattribute();
      // Two rows: nothing says whose they are, so no package lists or restores one.
      for (const packageId of [ORIGINAL, COPY]) {
        expect(await consoleHistory(p, packageId)).toEqual([]);
        expectNotFound(await rollback(p, 1, packageId));
      }
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy v2`]);

      // One row: the old versions of the deleted copy are still listed, and still restored.
      await deleteCopysDoc(p);
      expect(await consoleHistory(p, ORIGINAL)).toEqual([1, 2, 3, 4, 5]);
      expect((await rollback(p, 5, ORIGINAL)).status).toBe(200);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:copy v2`]);
      // The deletion itself was recorded after the change, so it is the copy's.
      expectNotFound(await rollback(p, 6, ORIGINAL));
    }, LIMIT);

    it('a name only a disabled package holds: the history naming no package answers as before (no 404, as the types the read judges by holder answer)', async () => {
      const p = await boot(environmentId);
      await p.install(ORIGINAL, 'handbook');
      await p.save(ORIGINAL, 'original v1');
      p.engine.registry.disablePackage(ORIGINAL);
      expect((await p.protocol.historyMetaItem({ type: 'doc', name: DOC })).events).toHaveLength(1);
    }, LIMIT);

    it('CONTROL: a type outside the list still answers 400 to `?package=` at every door', async () => {
      const p = await boot(environmentId);
      await p.install(ORIGINAL, 'handbook');
      for (const answer of [
        await p.door('GET', '/history', { package: ORIGINAL }, {}, 'capability'),
        await p.door('GET', '/diff', { package: ORIGINAL }, {}, 'capability'),
        await p.door('POST', '/rollback', { package: ORIGINAL }, { toVersion: 1 }, 'capability'),
      ]) expect({ code: answer.code, status: answer.status }, JSON.stringify(answer.body)).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    }, LIMIT);
  });

  describe(`what a type needs before it joins the list, measured for doc · ${kernel}`, () => {
    it('one stored row per package for a name, and every /meta write door names the package: the save, the draft, the publish, the delete and the rollback', async () => {
      const p = await duplicated(environmentId);
      await p.protocol.saveMetaItem({ type: 'doc', name: DOC, item: body('copy draft'), packageId: COPY, mode: 'draft' });
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy v2`, `${COPY}:draft:copy draft`]);
      await p.protocol.publishMetaItem({ type: 'doc', name: DOC, packageId: COPY });
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy draft`]);
      await p.protocol.rollbackMetaItem({ type: 'doc', name: DOC, toVersion: 4, packageId: COPY });
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`, `${COPY}:active:copy v1`]);
      await deleteCopysDoc(p);
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`]);
      // Each of those writes recorded its package.
      expect((await p.recorded()).map((entry) => entry.slice(entry.indexOf(':') + 1))).not.toContain('null');
    }, LIMIT);

    it('a read naming a package answers that package\'s doc', async () => {
      const p = await duplicated(environmentId);
      for (const [packageId, text] of [[ORIGINAL, 'original v2'], [COPY, 'copy v2']] as const) {
        const answer = await p.door('GET', '', { package: packageId });
        expect({ packageId: answer.body.packageId, content: answer.body.item?.content }, JSON.stringify(answer.body)).toEqual({ packageId, content: text });
      }
    }, LIMIT);

    it('a package\'s row beside the environment\'s own is two holders: refused naming the package, which reads its own version', async () => {
      const p = await boot(environmentId);
      await p.install(ORIGINAL, 'handbook');
      const now = new Date().toISOString();
      const own = body('environment');
      await (p.engine as any).insert('sys_metadata', {
        id: 'seed_environment', type: 'doc', name: DOC, package_id: null, state: 'active',
        metadata: JSON.stringify(own), checksum: hashSpec(own, 'doc'), version: 1, created_at: now, updated_at: now,
      }, SYSTEM);
      await p.save(ORIGINAL, 'original v1');
      expect(await p.rowsOf()).toEqual([':active:environment', `${ORIGINAL}:active:original v1`]);
      const bare = await p.door('GET', '/history');
      expect({ code: bare.code, status: bare.status }, JSON.stringify(bare.body)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
      expect(await consoleHistory(p, ORIGINAL)).toEqual([1]);
    }, LIMIT);

    it('beside a doc another package ships in code, a rollback is refused by the seal and writes nothing', async () => {
      const p = await boot(environmentId);
      await p.install(ORIGINAL, 'handbook');
      await p.install(COPY, 'manual');
      await p.save(ORIGINAL, 'original v1');
      await p.save(ORIGINAL, 'original v2');
      p.engine.registry.registerItem('doc' as any, body('shipped') as any, 'name' as any, COPY);
      for (const packageId of [undefined, ORIGINAL]) {
        const answer = await rollback(p, 1, packageId);
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer.body)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
      }
      expect(await p.rowsOf()).toEqual([`${ORIGINAL}:active:original v2`]);
    }, LIMIT);
  });
}
