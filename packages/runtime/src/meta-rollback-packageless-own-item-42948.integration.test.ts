// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42948] A per-item rollback naming no package, of a name another
 * namespace's package ships, where a package holds its OWN stored item of
 * that name.
 *
 * Package `crm` (namespace `crm`) ships X in code. Package `hr` (namespace
 * `hr`) holds its own active row X, saved twice naming hr. The read, the
 * save, the delete and the publish of X naming no package refuse there: two
 * packages hold the name (`ownItemHoldersRefusal`, #42012, #42324, #42531).
 * The rollback naming no package asks the same question.
 *
 * ## FROM (measured on `main` 180bb1f9 over this file's compositions)
 *
 * The rollback took its address from the stored rows alone, which know hr and
 * not the shipper: it answered success and wrote hr's version 1 over hr's
 * current item. On a kernel bound to an environment that was every type below,
 * in both registration orders. On a kernel with none the registry's own
 * judgment refused most of them; an `action` in both orders and an
 * `email_template` crm ships first were overwritten there too.
 *
 * ## TO (pinned here)
 *
 * For every type whose items the read judges by holder it answers `409
 * RESOURCE_CONFLICT` naming both packages, and every stored row and version
 * stays. The rollback naming the package restores that package's version.
 *
 * [ruling 7951138762] For `dashboard`, `report`, `app`, `page`, `hook`, `book`
 * and `analytics_cube` the history, diff and rollback doors refused
 * `?package=` `400`; they take it now, record each version's package, and
 * refuse a request naming none while two rows are stored under the name (the
 * rollback wrote hr's version into crm's row). A version recorded before
 * names no writer: it is restorable while the name has one stored row, and is
 * nobody's while it has two (ruling 7517889498).
 *
 * Beside the environment's overlay of crm's name, a rollback of a `dashboard`
 * naming no package wrote hr's body into the overlay's row. It is refused now,
 * with hr enabled and disabled; a `flow` was refused there already.
 *
 * ## Answers as before (pinned here, green FROM and TO)
 *
 *  - two packages' stored rows of a name nobody ships: refused already, by the
 *    name's row slots (`historySlotOf`);
 *  - an item locked against writes: `403 ITEM_LOCKED`, answered before the
 *    holders.
 *
 * ## CONTROLs
 *
 *  - the rollback naming hr restores hr's version;
 *  - a rollback naming no package where hr alone holds the name, or where crm is
 *    disabled restores it.
 *
 * The composition is the harness of
 * `meta-publish-packageless-own-item-42531.integration.test.ts`: a REAL
 * `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin` and the REAL `ObjectStackProtocolImplementation`. The
 * rollbacks call the protocol's `rollbackMetaItem`, the verb
 * `POST /api/v1/meta/:type/:name/rollback` delegates to.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, isPackageScopedType } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';
import { loadDisabledPackageIds } from './package-state-store.js';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES, PACKAGE_SLOTTED_METADATA_TYPES } from '@objectstack/spec/api';

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
const PLATFORM_PKG = 'com.objectstack.platform';
const ENV = 'platform';
const X = 'qa_shared_x';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const envSnapshot = { OS_HOME: process.env.OS_HOME };
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-42948-home-'));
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

/**
 * One process over the database in `dir`. `opts.protocolEnvironmentId` binds
 * the protocol to an environment, as a per-environment kernel does.
 */
async function boot(dir: string, opts: { protocolEnvironmentId?: string } = {}) {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: join(dir, 'data.sqlite') },
    useNullAsDefault: true,
  });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);

  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, PLATFORM_PKG);
  // The boot seed, planted before any package row is installed.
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

  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, opts.protocolEnvironmentId, 'package-author');
  services.set('protocol', protocol);

  let destroyed = false;
  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    await engine.destroy();
  };
  cleanup.push(destroy);

  return {
    engine,
    protocol,
  };
}

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-42948-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Row = Record<string, any>;
type Order = 'shipped first' | 'shipped last';
type Kernel = 'environment kernel' | 'kernel with no environment';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const KERNELS: ReadonlyArray<readonly [Kernel, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

/** What a type's create seed lacks of a valid body. */
const EXTRA: Record<string, Row> = {
  action: { objectName: 'qa_obj_a' },
  analytics_cube: { sql: 'qa_obj_a', measures: { n: { label: 'N', type: 'count', sql: 'id' } }, dimensions: { d: { label: 'D', type: 'string', sql: 'id' } } },
  book: { groups: [] },
  ai_context: { object: 'qa_obj_a' },
  connector: { type: 'api', authentication: { type: 'none' } },
  hook: { object: 'qa_obj_a', events: ['beforeInsert'], body: { language: 'js', source: 'return;' } },
  knowledge_source: { source: { kind: 'object', object: 'qa_obj_a', content: ['name'] } },
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
  tool: { binding: { type: 'action', objectName: 'qa_obj_a', name: 'do_it' }, description: 'd', parameters: { type: 'object', properties: {} } },
  webhook: { url: 'https://example.com/x', object: 'qa_obj_a', triggers: ['create'] },
};
/** The key a type shows its caption under: a cube's is `title`. */
const captionKey = (type: string): 'label' | 'title' => (type === 'analytics_cube' ? 'title' : 'label');
const bodyOf = (type: string, label: string, extra: Row = {}): Row => ({
  ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(EXTRA[type] ?? {}), name: X, [captionKey(type)]: label, ...extra,
});

type Booted = Awaited<ReturnType<typeof boot>>;

/** One stored row of X: saved through the door naming its package, or `laid` straight into the store, as every package-unbound one is. */
type Held = { packageId: string | null; state: 'active' | 'draft'; body: Row; laid?: true };

async function hold(p: Booted, type: string, row: Held) {
  if (row.packageId !== null && !row.laid) {
    const mode = row.state === 'draft' ? { mode: 'draft' } : {};
    await (p.protocol as any).saveMetaItem({ type, name: X, item: row.body, packageId: row.packageId, ...mode });
    return;
  }
  const now = new Date().toISOString();
  await (p.engine as any).insert('sys_metadata', {
    id: `seed_${row.packageId ?? 'unbound'}_${row.state}`, type, name: X, package_id: row.packageId, state: row.state,
    metadata: JSON.stringify(row.body), checksum: hashSpec(row.body, type), version: 1, created_at: now, updated_at: now,
  }, { context: { isSystem: true } });
}

/**
 * crm and hr installed through the protocol; crm's X registered in code
 * before hr installs (`shipped first`), after the rows are laid (`shipped
 * last`), or not at all (`shipped by nobody`).
 */
async function composition(type: string, order: Order | 'shipped by nobody', environmentId: string | undefined, rows: readonly Held[], shipped: Row = {}) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const ship = () => p.engine.registry.registerItem(type as any, bodyOf(type, 'Shipped by crm', shipped) as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
  await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  await install(HR, 'hr');
  for (const row of rows) await hold(p, type, row);
  if (order === 'shipped last') ship();
  return p;
}

const held = (type: string, label: string, packageId = HR, extra: Row = {}): Held => ({ packageId, state: 'active', body: bodyOf(type, label, extra) });
/** hr's own item, saved twice. */
const hrTwice = (type: string): Held[] => [held(type, 'hr v1'), held(type, 'hr v2')];

/** `PACKAGE:STATE:LABEL` of every stored row of X. */
async function rowsOfX(p: Booted): Promise<string[]> {
  const rows = (await (p.engine as any).find('sys_metadata', { where: { name: X } })) as any[];
  return rows
    .map((r) => `${r.package_id ?? ''}:${r.state}:${(typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata)?.[captionKey(r.type)]}`)
    .sort();
}

/** How many versions of X are recorded. */
const versionsOfX = async (p: Booted): Promise<number> =>
  ((await (p.engine as any).find('sys_metadata_history', { where: { name: X }, context: { isSystem: true } })) as any[]).length;

/** The door's answer: success, or a refusal's `code`, `status` and `message`. */
type Answer = { success?: unknown; code?: unknown; status?: unknown; message?: string };
const rollback = (p: Booted, request: Row): Promise<Answer> => (p.protocol as any).rollbackMetaItem({ name: X, toVersion: 1, ...request }).then(
  (ok: any) => ({ success: ok?.success }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** The refusal naming both holders: the envelope, and each package named in its message. */
function expectRefusedNamingBoth(answer: Answer) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.message).toContain(CRM);
  expect(answer.message).toContain(HR);
}

/**
 * The types these doors address by package and the metadata service keeps by
 * name alone, of those the read judges by holder. [#43568, #43742] It never
 * judges a `doc`, `view`, `form`, `datasource`, `seed`, `translation`,
 * `position` or `external_catalog` by holder, so their cases are
 * `meta-rollback-doc-per-package-43568.integration.test.ts` and
 * `meta-rollback-seven-types-per-package-43742.integration.test.ts`.
 */
const NAME_KEPT = PACKAGE_ADDRESSED_HISTORY_META_TYPES.filter((type) => !PACKAGE_SLOTTED_METADATA_TYPES.includes(type) && isPackageScopedType(type));
/** The types whose items the read naming no package judges by holder. */
const TYPES = [
  'action', 'agent', 'ai_context', 'connector', 'dataset', 'email_template', 'flow',
  'knowledge_source', 'mapping', 'permission', 'skill', 'tool', 'webhook',
  ...NAME_KEPT,
];

const historyOf = async (p: Booted, type: string, packageId?: string): Promise<number> =>
  (await (p.protocol as any).historyMetaItem({ type, name: X, ...(packageId ? { packageId } : {}) })).events.length;

describe('a per-item rollback naming no package beside another package\'s own item (#42948)', () => {
  it('pins types this door addresses by package', () => {
    expect(TYPES.filter((type) => !PACKAGE_ADDRESSED_HISTORY_META_TYPES.includes(type))).toEqual([]);
    expect([...NAME_KEPT].sort()).toEqual(['analytics_cube', 'app', 'book', 'dashboard', 'hook', 'page', 'report']);
  });

  for (const type of TYPES) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`${type} · ${kernel} · ${order}: refused naming both as the read is, nothing written; naming hr restores hr's version`, async () => {
      const p = await composition(type, order, environmentId, hrTwice(type));
      const before = await versionsOfX(p);
      await expect((p.protocol as any).getMetaItem({ type, name: X })).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });

      expectRefusedNamingBoth(await rollback(p, { type }));
      expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v2`]);
      expect(await versionsOfX(p)).toBe(before);

      const named = await rollback(p, { type, packageId: HR });
      expect(named.success, JSON.stringify(named)).toBe(true);
      expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v1`]);
    }, 60_000);
  }

  // The ruling refuses the rollback there, not the two doors that only read: on
  // a kernel with no environment the registry's judgment would refuse them too.
  for (const type of NAME_KEPT) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`${type} · ${kernel} · ${order}: the history and the diff naming no package still answer hr's versions beside crm's shipped item`, async () => {
      const p = await composition(type, order, environmentId, hrTwice(type));
      expect(await historyOf(p, type)).toBe(2);
      const diff = await (p.protocol as any).diffMetaItem({ type, name: X, fromVersion: 1, toVersion: 2 });
      expect(JSON.stringify(diff)).toContain('hr v2');
      expectRefusedNamingBoth(await rollback(p, { type }));
    }, 60_000);
  }

  for (const type of ['dashboard', 'report']) for (const [kernel, environmentId] of KERNELS) {
    it(`${type} · ${kernel}: the environment's overlay of a name two packages ship: the read serves it, and every door naming no package answers it`, async () => {
      const p = await composition(type, 'shipped first', environmentId, []);
      for (const label of ['overlay v1', 'overlay v2']) await (p.protocol as any).saveMetaItem({ type, name: X, item: bodyOf(type, label) });
      p.engine.registry.registerItem(type as any, bodyOf(type, 'Shipped by hr') as any, 'name' as any, HR);
      expect((await (p.protocol as any).getMetaItem({ type, name: X })).item.label).toBe('overlay v2');
      expect(await historyOf(p, type)).toBe(2);
      const diff = await (p.protocol as any).diffMetaItem({ type, name: X, fromVersion: 1, toVersion: 2 });
      expect(JSON.stringify(diff)).toContain('overlay v2');
      const answer = await rollback(p, { type });
      expect(answer.success, JSON.stringify(answer)).toBe(true);
      expect(await rowsOfX(p)).toEqual([':active:overlay v1']);
    }, 60_000);
  }

  for (const type of NAME_KEPT) for (const [kernel, environmentId] of KERNELS) {
    describe(`${type} · ${kernel}: the doors address a package (ruling 7951138762)`, () => {
      it('two packages\' stored rows nobody ships: refused naming both at every door; each package reads and restores its own versions', async () => {
        const p = await composition(type, 'shipped by nobody', environmentId, [held(type, 'crm v1', CRM), held(type, 'crm v2', CRM), ...hrTwice(type)]);
        const rows = await rowsOfX(p);
        expect(rows).toEqual([`${CRM}:active:crm v2`, `${HR}:active:hr v2`]);
        const before = await versionsOfX(p);

        for (const toVersion of [1, 3]) expectRefusedNamingBoth(await rollback(p, { type, toVersion }));
        await expect(historyOf(p, type)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        await expect((p.protocol as any).diffMetaItem({ type, name: X, fromVersion: 1, toVersion: 2 })).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        // crm's version 1 is not hr's to restore, and hr's version 3 is not crm's.
        for (const [packageId, toVersion] of [[HR, 1], [CRM, 3]] as const) {
          const foreign = await rollback(p, { type, packageId, toVersion });
          expect({ code: foreign.code, status: foreign.status }, JSON.stringify(foreign)).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        }
        expect(await rowsOfX(p)).toEqual(rows);
        expect(await versionsOfX(p)).toBe(before);

        expect(await historyOf(p, type, HR)).toBe(2);
        expect(await historyOf(p, type, CRM)).toBe(2);
        const own = await (p.protocol as any).diffMetaItem({ type, name: X, fromVersion: 3, toVersion: 4, packageId: HR });
        expect(JSON.stringify(own)).toContain('hr v1');
        const named = await rollback(p, { type, packageId: HR, toVersion: 3 });
        expect(named.success, JSON.stringify(named)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${CRM}:active:crm v2`, `${HR}:active:hr v1`]);
      }, 60_000);

      it('a version recorded with no writer: hr\'s while its row is the one stored, nobody\'s once crm stores one too', async () => {
        const p = await composition(type, 'shipped first', environmentId, hrTwice(type));
        // The versions as a build before this change recorded them.
        await (p.engine as any).update('sys_metadata_history', { package_id: null }, { where: { name: X }, multi: true, context: { isSystem: true } });
        const unwritten = (await (p.engine as any).find('sys_metadata_history', { where: { name: X }, context: { isSystem: true } })) as any[];
        expect(unwritten.map((row) => row.package_id ?? null)).toEqual([null, null]);
        const sole = await rollback(p, { type, packageId: HR });
        expect(sole.success, JSON.stringify(sole)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v1`]);

        const q = await composition(type, 'shipped by nobody', environmentId, hrTwice(type));
        await (q.engine as any).update('sys_metadata_history', { package_id: null }, { where: { name: X }, multi: true, context: { isSystem: true } });
        await hold(q, type, held(type, 'crm v1', CRM));
        const rows = await rowsOfX(q);
        for (const packageId of [HR, CRM]) {
          const answer = await rollback(q, { type, packageId });
          expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        }
        expect(await rowsOfX(q)).toEqual(rows);
      }, 60_000);

      it('hr disabled, the one holder: the history naming no package is the by-name read\'s absence; enabled again it is served', async () => {
        const p = await composition(type, 'shipped by nobody', environmentId, hrTwice(type));
        p.engine.registry.disablePackage(HR);
        await expect(historyOf(p, type)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        p.engine.registry.enablePackage(HR);
        expect(await historyOf(p, type)).toBe(2);
      }, 60_000);

      it('a package that neither ships nor stores the name is refused, nothing written', async () => {
        const p = await composition(type, 'shipped by nobody', environmentId, hrTwice(type));
        const answer = await rollback(p, { type, packageId: CRM });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v2`]);
      }, 60_000);
    });
  }

  // `dashboard` for the seven types, whose overlay the save door stores; `flow`
  // for the other thirteen, whose overlay row is laid (that door refuses it).
  for (const type of ['dashboard', 'flow']) for (const [kernel, environmentId] of KERNELS) for (const hrIs of ['enabled', 'disabled']) {
    it(`${type} · ${kernel}: the environment's overlay of crm's name beside hr's own row, hr ${hrIs}: refused for every version, nothing written; naming a package writes only its row`, async () => {
      const laid: Held = { packageId: null, state: 'active', body: bodyOf(type, 'overlay v1'), laid: true };
      const p = await composition(type, 'shipped first', environmentId, type === 'flow' ? [laid] : []);
      if (type === 'dashboard') {
        for (const label of ['overlay v1', 'overlay v2']) await (p.protocol as any).saveMetaItem({ type, name: X, item: bodyOf(type, label) });
      }
      for (const row of hrTwice(type)) await hold(p, type, row);
      if (hrIs === 'disabled') p.engine.registry.disablePackage(HR);
      const overlay = type === 'flow' ? 'overlay v1' : 'overlay v2';
      const rows = [`:active:${overlay}`, `${HR}:active:hr v2`];
      expect(await rowsOfX(p)).toEqual(rows);
      const recorded = await versionsOfX(p);
      for (let toVersion = 1; toVersion <= recorded; toVersion++) {
        const answer = await rollback(p, { type, toVersion });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
      }
      expect(await rowsOfX(p)).toEqual(rows);
      expect(await versionsOfX(p)).toBe(recorded);

      // hr's first version is not the overlay's, whichever package is named.
      const hrV1 = recorded - 1;
      const crossed = await rollback(p, { type, packageId: CRM, toVersion: hrV1 });
      expect({ code: crossed.code, status: crossed.status }, JSON.stringify(crossed)).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
      expect((await rollback(p, { type, packageId: HR, toVersion: hrV1 })).success).toBe(true);
      expect(await rowsOfX(p)).toEqual([`:active:${overlay}`, `${HR}:active:hr v1`]);
      if (type === 'dashboard') {
        expect((await rollback(p, { type, packageId: CRM, toVersion: 1 })).success).toBe(true);
        expect(await rowsOfX(p)).toEqual([':active:overlay v1', `${HR}:active:hr v1`]);
      }
    }, 60_000);
  }

  for (const [kernel, environmentId] of KERNELS) {
    describe(`answers as before · ${kernel}`, () => {
      it('two packages\' stored rows of a flow nobody ships: refused naming both, every row stays', async () => {
        const p = await composition('flow', 'shipped by nobody', environmentId, [held('flow', 'crm v1', CRM), ...hrTwice('flow')]);
        const rows = await rowsOfX(p);
        expect(rows).toEqual([`${CRM}:active:crm v1`, `${HR}:active:hr v2`]);
        for (const toVersion of [1, 2]) expectRefusedNamingBoth(await rollback(p, { type: 'flow', toVersion }));
        expect(await rowsOfX(p)).toEqual(rows);
      }, 60_000);

      it('hr\'s locked flow answers its lock first', async () => {
        // The metadata API never sets a lock, so the locked row is laid.
        const p = await composition('flow', 'shipped first', environmentId, [{ ...held('flow', 'hr own', HR, { _lock: 'full' }), laid: true }]);
        const answer = await rollback(p, { type: 'flow' });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'ITEM_LOCKED', status: 403 });
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr own`]);
      }, 60_000);
    });

    describe(`CONTROL · ${kernel}`, () => {
      for (const type of ['flow', ...NAME_KEPT]) {
        it(`${type}: hr alone holds the name: the rollback naming no package restores hr's version`, async () => {
          const p = await composition(type, 'shipped by nobody', environmentId, hrTwice(type));
          const answer = await rollback(p, { type });
          expect(answer.success, JSON.stringify(answer)).toBe(true);
          expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v1`]);
        }, 60_000);
      }

      it('dashboard: the environment\'s overlay of a name crm ships, the one stored row: the rollback naming no package restores it', async () => {
        const p = await composition('dashboard', 'shipped first', environmentId, [{ packageId: null, state: 'active', body: bodyOf('dashboard', 'overlay v1') }]);
        const saved = await (p.protocol as any).saveMetaItem({ type: 'dashboard', name: X, item: bodyOf('dashboard', 'overlay v2') }).then(() => null, (e: any) => e);
        expect(saved, String(saved?.message)).toBeNull();
        const toVersion = Math.max(...((await (p.engine as any).find('sys_metadata_history', { where: { name: X }, context: { isSystem: true } })) as any[]).map((r) => Number(r.version)));
        const answer = await rollback(p, { type: 'dashboard', toVersion });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([':active:overlay v2']);
      }, 60_000);

      it('crm ships the name and is disabled: hr is the one holder, and its version is restored', async () => {
        const p = await composition('flow', 'shipped first', environmentId, hrTwice('flow'));
        p.engine.registry.disablePackage(CRM);
        const answer = await rollback(p, { type: 'flow' });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v1`]);
      }, 60_000);
    });
  }
});
