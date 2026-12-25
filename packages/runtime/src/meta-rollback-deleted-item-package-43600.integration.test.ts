// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43600, ADR-0070 D1] A per-item rollback naming no package, of an item that
 * was deleted.
 *
 * Package `hr` holds its own item X, saved twice naming hr. X is deleted, so
 * no row of the name is stored. An administrator restores version 1 and names
 * no package.
 *
 * ## FROM (measured on `main` 6d5da653 over this file's compositions)
 *
 * The rollback answered success and stored X bound to NO package, on both
 * kernels, for every type below: with no row left, nothing it read said whose
 * the item was. The list of hr's items left X out, also after a restart. The
 * version it restored records hr (`sys_metadata_history.package_id`).
 *
 * ## TO (pinned here)
 *
 * The version goes back into the package it records, as the rollback naming
 * that package restores it: the row, the new version, the receipt, the read
 * and hr's list say hr, also after a restart.
 *
 * ## Answers as before (pinned here, green FROM and TO)
 *
 * The restore stays the one into no package where:
 *  - the version records no package (the environment's own item, or a version
 *    saved before the column was written);
 *  - the package cannot take it: uninstalled, disabled or read-only since, or
 *    the organization customization package, for a type it does not take;
 *  - the package's own judgment refuses the body now, where the restore into
 *    no package is accepted (it dropped the dependency the body needs).
 *
 * And every refusal stands: a version another package recorded, while one row
 * of the name is stored; a name a package ships in code (a sealed type); a
 * permission set whose body names an owner; a delete's own version.
 *
 * The composition is the harness of
 * `meta-rollback-packageless-own-item-42948.integration.test.ts`: a REAL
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
import { getMetadataCreateSeed, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES } from '@objectstack/spec/api';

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
  home = mkdtempSync(join(tmpdir(), 'os-43600-home-'));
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
 * the protocol to an environment, as a per-environment kernel does, and
 * `opts.channel` is `'environment'` for a kernel whose saves the runtime
 * authoring rules judge.
 */
async function boot(dir: string, opts: { protocolEnvironmentId?: string; channel?: 'package-author' | 'environment' } = {}) {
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

  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, opts.protocolEnvironmentId, opts.channel ?? 'package-author');
  protocol.registerMutationProjector('job', async () => undefined);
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
    protocol: protocol as any,
    destroy,
    dir,
  };
}

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-43600-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Row = Record<string, any>;
type Booted = Awaited<ReturnType<typeof boot>>;
const KERNELS: ReadonlyArray<readonly [string, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

/** What a type's create seed lacks of a valid body. */
const EXTRA: Record<string, Row> = {
  job: { schedule: { type: 'interval', intervalMs: 60000 }, pull: { mapping: 'orders_pull' } },
  action: { objectName: 'qa_obj_a' },
  analytics_cube: { sql: 'qa_obj_a', measures: { n: { label: 'N', type: 'count', sql: 'id' } }, dimensions: { d: { label: 'D', type: 'string', sql: 'id' } } },
  book: { groups: [] },
  ai_context: { object: 'qa_obj_a' },
  connector: { type: 'api', authentication: { type: 'none' } },
  doc: { content: 'Text of the shared doc.' },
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
/**
 * `api` and `picklist` are code-only: no item of theirs is saved through the
 * metadata door. [#43742, #43918] The types the read never judges by holder,
 * less `doc`, are in `meta-rollback-seven-types-per-package-43742.integration.test.ts`.
 */
const TYPES = PACKAGE_ADDRESSED_HISTORY_META_TYPES.filter((type) => (isPackageScopedType(type) || type === 'doc') && type !== 'api' && type !== 'picklist');

const install = (p: Booted, id: string, namespace: string, dependencies?: Record<string, string>) => p.protocol.installPackage({
  manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace, ...(dependencies ? { dependencies } : {}) }, overwrite: true,
});
const save = (p: Booted, type: string, label: string, packageId?: string, extra: Row = {}) =>
  p.protocol.saveMetaItem({ type, name: X, item: bodyOf(type, label, extra), ...(packageId ? { packageId } : {}) });
const remove = (p: Booted, type: string, packageId?: string) => p.protocol.deleteMetaItem({ type, name: X, ...(packageId ? { packageId } : {}) });

/** crm and hr installed; hr's X saved twice, then deleted. */
async function deletedItem(type: string, environmentId: string | undefined, extra: Row = {}) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  await install(p, CRM, 'crm');
  await install(p, HR, 'hr');
  for (const label of ['hr v1', 'hr v2']) await save(p, type, label, HR, extra);
  await remove(p, type, HR);
  expect(await rowsOfX(p)).toEqual([]);
  return p;
}

const find = async (p: Booted, object: string, where: Row): Promise<any[]> => (p.engine as any).find(object, { where, context: { isSystem: true } });

/** `PACKAGE:STATE:LABEL` of every stored row of X, the package empty for a row bound to none. */
async function rowsOfX(p: Booted): Promise<string[]> {
  return (await find(p, 'sys_metadata', { name: X }))
    .map((r) => `${r.package_id ?? ''}:${r.state}:${(typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata)?.[captionKey(r.type)]}`)
    .sort();
}

/** `OPERATION:PACKAGE` of the newest version of X; the environment's own is marked `sys_metadata`. */
async function newestVersionOfX(p: Booted): Promise<string> {
  const newest = (await find(p, 'sys_metadata_history', { name: X })).sort((a, b) => b.version - a.version)[0];
  return `${newest.operation_type}:${newest.package_id ?? ''}`;
}

/** The door's answer: the receipt's `message` on success, or a refusal's `code`, `status` and `message`. */
type Answer = { success?: unknown; code?: unknown; status?: unknown; message: string };
const rollback = (p: Booted, type: string, request: Row = {}): Promise<Answer> => p.protocol.rollbackMetaItem({ type, name: X, toVersion: 1, ...request }).then(
  (ok: any) => ({ success: ok?.success, message: String(ok?.message) }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** Restored into hr: the row, the new version and the receipt. */
async function expectRestoredIntoHr(p: Booted, answer: Answer) {
  expect(answer.success, JSON.stringify(answer)).toBe(true);
  expect(answer.message).toContain(`package=${HR}`);
  expect(await rowsOfX(p)).toEqual([`${HR}:active:hr v1`]);
  expect(await newestVersionOfX(p)).toBe(`revert:${HR}`);
}

/** Restored bound to no package, as before. */
async function expectRestoredIntoNoPackage(p: Booted, answer: Answer, label = 'hr v1') {
  expect(answer.success, JSON.stringify(answer)).toBe(true);
  expect(answer.message).not.toContain('package=');
  expect(await rowsOfX(p)).toEqual([`:active:${label}`]);
}

/** Refused, nothing written. */
async function expectRefused(p: Booted, answer: Answer, code: string, status: number, rows: string[] = []) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code, status });
  expect(await rowsOfX(p)).toEqual(rows);
}

/** hr's list of `type` holds X, and the read naming no package answers hr's X. */
async function expectServedAsHrs(p: Booted, type: string) {
  const { item } = await p.protocol.getMetaItem({ type, name: X });
  expect({ caption: item?.[captionKey(type)], packageId: item?._packageId }).toEqual({ caption: 'hr v1', packageId: HR });
  const { items } = await p.protocol.getMetaItems({ type, packageId: HR });
  expect((items as any[]).filter((i) => i.name === X).map((i) => i[captionKey(type)])).toEqual(['hr v1']);
}

describe('a per-item rollback naming no package of a deleted item (#43600)', () => {
  for (const type of TYPES) for (const [kernel, environmentId] of KERNELS) {
    it(`${type} · ${kernel}: the version goes back into the package it records, also after a restart`, async () => {
      const p = await deletedItem(type, environmentId);
      await expectRestoredIntoHr(p, await rollback(p, type));
      await expectServedAsHrs(p, type);
      const audited = (await find(p, 'sys_metadata_audit', { name: X })).filter((r) => r.operation === 'rollback');
      expect(audited.map((r) => `${r.outcome}:${r.code}`)).toEqual(['allowed:ok']);

      await p.destroy();
      const q = await boot(p.dir, { protocolEnvironmentId: environmentId });
      await q.protocol.loadMetaFromDb();
      await expectServedAsHrs(q, type);
    }, 60_000);
  }

  for (const [kernel, environmentId] of KERNELS) {
    describe(kernel, () => {
      for (const type of ['skill', 'dataset', 'dashboard']) {
        it(`${type}: the rollback naming hr restores it into hr; one naming crm is refused`, async () => {
          const p = await deletedItem(type, environmentId);
          await expectRefused(p, await rollback(p, type, { packageId: CRM }), 'VERSION_NOT_FOUND', 404);
          await expectRestoredIntoHr(p, await rollback(p, type, { packageId: HR }));
        }, 60_000);

        it(`${type}: an item that never had a package is restored into none`, async () => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          await install(p, HR, 'hr');
          // A new item names a package, so the environment's own row is laid.
          const body = bodyOf(type, 'env v0');
          const now = new Date().toISOString();
          await (p.engine as any).insert('sys_metadata', {
            id: 'seed_unbound', type, name: X, package_id: null, state: 'active',
            metadata: JSON.stringify(body), checksum: hashSpec(body, type), version: 1, created_at: now, updated_at: now,
          }, { context: { isSystem: true } });
          await save(p, type, 'env v1');
          await remove(p, type);
          expect(await rowsOfX(p)).toEqual([]);
          await expectRestoredIntoNoPackage(p, await rollback(p, type), 'env v1');
          expect(await newestVersionOfX(p)).toBe('revert:sys_metadata');
        }, 60_000);

        it(`${type}: two packages held the name: a deleted holder's version is refused while the other's row is stored, and goes back to its own package once neither is`, async () => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          await install(p, CRM, 'crm');
          await install(p, HR, 'hr');
          await save(p, type, 'hr v1', HR);
          await save(p, type, 'crm v2', CRM);
          await remove(p, type, HR);
          await expectRefused(p, await rollback(p, type), 'VERSION_NOT_FOUND', 404, [`${CRM}:active:crm v2`]);
          await remove(p, type, CRM);
          await expectRestoredIntoHr(p, await rollback(p, type));
          // crm's version is not hr's, whose row is stored again.
          await expectRefused(p, await rollback(p, type, { toVersion: 2 }), 'VERSION_NOT_FOUND', 404, [`${HR}:active:hr v1`]);
        }, 60_000);

        it(`${type}: a version that records no package is restored into none`, async () => {
          const p = await deletedItem(type, environmentId);
          await (p.engine as any).update('sys_metadata_history', { package_id: null }, { where: { name: X }, multi: true, context: { isSystem: true } });
          await expectRestoredIntoNoPackage(p, await rollback(p, type));
        }, 60_000);

        it(`${type}: hr uninstalled since: restored into none, never bound to a package that is gone`, async () => {
          const p = await deletedItem(type, environmentId);
          await p.protocol.deletePackage({ packageId: HR });
          await expectRestoredIntoNoPackage(p, await rollback(p, type));
        }, 60_000);

        it(`${type}: hr disabled since: restored into none, as before; hr enabled again, deleting it and rolling it back once more puts it into hr`, async () => {
          const p = await deletedItem(type, environmentId);
          p.engine.registry.disablePackage(HR);
          await expectRestoredIntoNoPackage(p, await rollback(p, type));
          // The way back into hr for an item left bound to no package.
          p.engine.registry.enablePackage(HR);
          await remove(p, type);
          await expectRestoredIntoHr(p, await rollback(p, type));
        }, 60_000);

        it(`${type}: hr read-only since: restored into none, as before`, async () => {
          const p = await deletedItem(type, environmentId);
          (p.engine as any).manifests.set(HR, { id: HR, name: 'hr', version: '1.0.0', type: 'app', namespace: 'hr' });
          await expectRestoredIntoNoPackage(p, await rollback(p, type));
        }, 60_000);

        it(`${type}: the delete's own version is refused`, async () => {
          const p = await deletedItem(type, environmentId);
          await expectRefused(p, await rollback(p, type, { toVersion: 3 }), 'VERSION_NOT_RESTORABLE', 409);
        }, 60_000);
      }

      it('skill: a version recorded for the organization customization package, which takes no skill: restored into none', async () => {
        const p = await deletedItem('skill', environmentId);
        await p.protocol.ensureOrganizationCustomizationPackage({});
        await (p.engine as any).update('sys_metadata_history', { package_id: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID }, { where: { name: X }, multi: true, context: { isSystem: true } });
        await expectRestoredIntoNoPackage(p, await rollback(p, 'skill'));
      }, 60_000);

      it('dataset: hr dropped the dependency its dataset needs: a rollback naming hr is refused, one naming none restores it into none', async () => {
        const reads = { object: 'crm_deal', dimensions: [{ name: 'name', label: 'Name', field: 'name', type: 'string' }], measures: [{ name: 'deals', label: 'Deals', aggregate: 'count' }] };
        const p = await boot(newDir(), { protocolEnvironmentId: environmentId, channel: 'environment' });
        (p.engine as any).registerApp({
          id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm',
          objects: [{ name: 'crm_deal', label: 'Deal', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
        });
        await install(p, HR, 'hr', { [CRM]: '^1' });
        await save(p, 'dataset', 'hr v1', HR, reads);
        await remove(p, 'dataset', HR);
        await install(p, HR, 'hr');
        await expectRefused(p, await rollback(p, 'dataset', { packageId: HR }), 'INVALID_METADATA', 422);
        await expectRestoredIntoNoPackage(p, await rollback(p, 'dataset'));
        // Said once, for the operator: the package was asked and refused.
        const said = warnSpy.mock.calls.map((call: unknown[]) => String(call[0])).filter((line: string) => line.includes('[protocol.rollbackMetaItem]'));
        expect(said).toHaveLength(1);
        expect(said[0]).toContain(HR);
      }, 60_000);

      it('permission: a body that names its owner stays refused where no package is named', async () => {
        const p = await deletedItem('permission', environmentId, { packageId: HR });
        await expectRefused(p, await rollback(p, 'permission'), 'VALIDATION_ERROR', 400);
        await expectRestoredIntoHr(p, await rollback(p, 'permission', { packageId: HR }));
      }, 60_000);

      it('email_template: a deleted locale goes back beside the one still stored', async () => {
        const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
        await install(p, HR, 'hr');
        for (const locale of ['en-US', 'zh-CN']) await save(p, 'email_template', `hr ${locale}`, HR, { locale });
        await p.protocol.deleteMetaItem({ type: 'email_template', name: X, packageId: HR, member: 'zh-CN' });
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr en-US`]);
        const answer = await rollback(p, 'email_template', { toVersion: 2, member: 'zh-CN' });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr en-US`, `${HR}:active:hr zh-CN`]);
      }, 60_000);

      // crm ships X in code, registered before hr installs or after hr's item is deleted.
      for (const order of ['shipped first', 'shipped last']) {
        const shippedBeside = async (type: string) => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          const ship = () => p.engine.registry.registerItem(type as any, bodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
          await install(p, CRM, 'crm');
          if (order === 'shipped first') ship();
          await install(p, HR, 'hr');
          await save(p, type, 'hr v1', HR);
          await remove(p, type, HR);
          if (order === 'shipped last') ship();
          return p;
        };

        for (const [type, code, status] of [['skill', 'NOT_OVERRIDABLE', 403], ['flow', 'NOT_OVERRIDABLE', 403], ['permission', 'NAMESPACE_CONFLICT', 422]] as const) {
          it(`${type} · ${order}: crm ships the name: refused as before, nothing written`, async () => {
            const p = await shippedBeside(type);
            await expectRefused(p, await rollback(p, type), code, status);
          }, 60_000);
        }

        it(`dashboard · ${order}: crm ships the name: hr's version goes back into hr, never over crm's item`, async () => {
          const p = await shippedBeside('dashboard');
          await expectRestoredIntoHr(p, await rollback(p, 'dashboard'));
          const { item } = await p.protocol.getMetaItem({ type: 'dashboard', name: X, packageId: CRM });
          expect(item?.label).toBe('Shipped by crm');
        }, 60_000);
      }
    });
  }
});
