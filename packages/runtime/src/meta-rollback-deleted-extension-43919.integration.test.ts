// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43919, ADR-0070 D1] A rollback of a deleted `object_extension` or
 * `picklist_extension`.
 *
 * The customer's `.custom` package adds a field to the app's object (or a
 * value to its list), saved twice, then deleted. An administrator restores
 * version 1. The types take no `package` on this door, so the request names
 * none.
 *
 * ## FROM (measured on `main` 340ad9c0 over this composition, both kernels)
 *
 * `400 VALIDATION_ERROR`, "save it into the writable package (`?package=`)";
 * naming the package answered `400`, "Drop `package` from the request". No
 * request undid the delete, whatever state the package was in. The version
 * records the package (`sys_metadata_history.package_id`).
 *
 * ## TO (pinned here)
 *
 * The version goes back into the package it records and is served at once. While
 * that package cannot take it (uninstalled, read-only, disabled), the rollback
 * is refused naming the package and the reason, and nothing is written.
 *
 * ## Answers as before (pinned here, green FROM and TO)
 *
 * A name two packages hold: `409`. One holder left: another package's version
 * answers `404`. A version that records no package: `400`. A request naming a
 * package: `400`. The delete's own version: `409`.
 *
 * The composition is the harness of
 * `meta-rollback-deleted-item-package-43600.integration.test.ts`: a REAL
 * `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin` and the REAL `ObjectStackProtocolImplementation`. The
 * rollbacks call the protocol's `rollbackMetaItem`, the verb
 * `POST /api/v1/meta/:type/:name/rollback` delegates to.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';

const BASE = 'com.qa.crm';
const PAIR = 'com.qa.crm.custom';
/** A second writable package whose closure reaches the app. */
const PARTNER = 'com.qa.partner';
const PLATFORM_PKG = 'com.objectstack.platform';
const ACCOUNT = 'crm_account';
const LIST = 'crm_source';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const priorHome = process.env.OS_HOME;
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-43919-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  if (priorHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = priorHome;
  rmSync(home, { recursive: true, force: true });
});

type Row = Record<string, any>;

/** One process over the database in `dir`, the app registered from code. */
async function boot(dir: string, protocolEnvironmentId: string | undefined) {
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
  engine.registerApp({
    id: BASE, name: 'crm', version: '3.0.0', type: 'app', namespace: 'crm',
    picklists: [{ name: LIST, label: 'Source', options: [{ label: 'Web', value: 'web' }] }],
    objects: [{
      name: ACCOUNT,
      label: 'Account',
      fields: {
        name: { name: 'name', label: 'Name', type: 'text' },
        source: { name: 'source', label: 'Source', type: 'select', picklist: LIST },
      },
    }],
  } as any);
  await engine.syncSchemas();

  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, protocolEnvironmentId, 'package-author');
  services.set('protocol', protocol);

  let destroyed = false;
  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    await engine.destroy();
  };
  cleanup.push(destroy);
  return { engine: engine as any, protocol: protocol as any, destroy, dir };
}
type Booted = Awaited<ReturnType<typeof boot>>;

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-43919-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const KERNELS: ReadonlyArray<readonly [string, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

interface Subject {
  readonly type: 'object_extension' | 'picklist_extension';
  readonly name: string;
  /** The key a package adds, one per package so both can hold the name. */
  readonly key: Readonly<Record<string, string>>;
  readonly body: (packageId: string, label: string) => Row;
  /** What the served account shows beyond the app's own fields or values, as `KEY:LABEL`. */
  readonly served: (account: Row) => string[];
}

const SUBJECTS: readonly Subject[] = [
  {
    type: 'object_extension',
    name: ACCOUNT,
    key: { [PAIR]: 'region__c', [PARTNER]: 'partner_tier' },
    body(packageId, label) { return { extend: ACCOUNT, fields: { [this.key[packageId]!]: { type: 'text', label } } }; },
    served: (account) => Object.entries<Row>(account.fields)
      .filter(([key]) => key === 'region__c' || key === 'partner_tier')
      .map(([key, field]) => `${key}:${field.label}`),
  },
  {
    type: 'picklist_extension',
    name: LIST,
    key: { [PAIR]: 'show__c', [PARTNER]: 'partner__c' },
    body(packageId, label) { return { extend: LIST, options: [{ value: this.key[packageId]!, label }] }; },
    served: (account) => (account.fields.source.options as Row[]).filter((o) => o.value !== 'web').map((o) => `${o.value}:${o.label}`),
  },
];

const install = (p: Booted, id: string, namespace: string) => p.protocol.installPackage({
  manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace, dependencies: { [BASE]: '^3' } }, overwrite: true,
});
const installPair = (p: Booted) => install(p, PAIR, 'crm_custom');
const save = (p: Booted, s: Subject, packageId: string, label: string) =>
  p.protocol.saveMetaItem({ type: s.type, name: s.name, item: s.body(packageId, label), packageId });
const remove = (p: Booted, s: Subject, packageId: string) => p.protocol.deleteMetaItem({ type: s.type, name: s.name, packageId });

const find = (p: Booted, object: string, where: Row): Promise<any[]> => p.engine.find(object, { where, context: { isSystem: true } });
/** `PACKAGE:STATE` of every stored row of the name. */
const rowsOf = async (p: Booted, s: Subject) => (await find(p, 'sys_metadata', { type: s.type, name: s.name })).map((r) => `${r.package_id ?? ''}:${r.state}`).sort();
/** `VERSION:OPERATION:PACKAGE` of every version, oldest first. */
const logOf = async (p: Booted, s: Subject) => (await find(p, 'sys_metadata_history', { type: s.type, name: s.name }))
  .sort((a, b) => a.version - b.version).map((r) => `${r.version}:${r.operation_type}:${r.package_id ?? ''}`);
/** What both the registry and the object read serve; the two must agree. */
async function servedOn(p: Booted, s: Subject): Promise<string[]> {
  const { item } = await p.protocol.getMetaItem({ type: 'object', name: ACCOUNT });
  const read = s.served(item).sort();
  if (s.type === 'object_extension') expect(s.served(p.engine.registry.getObject(ACCOUNT)).sort()).toEqual(read);
  return read;
}

type Answer = { success?: unknown; code?: unknown; status?: unknown; message: string };
const rollback = (p: Booted, s: Subject, request: Row = {}): Promise<Answer> => p.protocol.rollbackMetaItem({ type: s.type, name: s.name, toVersion: 1, ...request }).then(
  (ok: any) => ({ success: ok?.success, message: String(ok?.message) }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** Refused with that envelope: no row, no version and nothing served moved. */
async function expectRefused(p: Booted, s: Subject, request: Row, code: string, status: number): Promise<Answer> {
  const before = { rows: await rowsOf(p, s), log: await logOf(p, s), served: await servedOn(p, s) };
  const answer = await rollback(p, s, request);
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code, status });
  expect({ rows: await rowsOf(p, s), log: await logOf(p, s), served: await servedOn(p, s) }).toEqual(before);
  return answer;
}

/** Restored into `packageId`, the one row of the name, and served at once. */
async function expectRestored(p: Booted, s: Subject, request: Row, packageId: string, label: string) {
  const answer = await rollback(p, s, request);
  expect(answer.success, JSON.stringify(answer)).toBe(true);
  expect(answer.message).toContain(`package=${packageId}`);
  expect(await rowsOf(p, s)).toEqual([`${packageId}:active`]);
  expect((await logOf(p, s)).at(-1)).toMatch(new RegExp(`^\\d+:revert:${packageId.replaceAll('.', '\\.')}$`));
  expect(await servedOn(p, s)).toEqual([`${s.key[packageId]}:${label}`]);
}

for (const s of SUBJECTS) for (const [kernel, environmentId] of KERNELS) {
  describe(`a rollback of a deleted ${s.type} (#43919) · ${kernel}`, () => {
    /** The pair's extension saved twice, then deleted: versions 1, 2 and the delete's 3. */
    async function deleted() {
      const p = await boot(newDir(), environmentId);
      await installPair(p);
      await install(p, PARTNER, 'partner');
      for (const label of ['v1', 'v2']) await save(p, s, PAIR, label);
      await remove(p, s, PAIR);
      expect(await rowsOf(p, s)).toEqual([]);
      expect(await servedOn(p, s)).toEqual([]);
      expect(await logOf(p, s)).toEqual([`1:create:${PAIR}`, `2:update:${PAIR}`, `3:delete:${PAIR}`]);
      return p;
    }

    it('the version goes back into the package it records and is served at once, also after a restart', async () => {
      const p = await deleted();
      await expectRestored(p, s, {}, PAIR, 'v1');
      const audited = (await find(p, 'sys_metadata_audit', { type: s.type, name: s.name })).filter((r) => r.operation === 'rollback');
      expect(audited.map((r) => `${r.outcome}:${r.code}`)).toEqual(['allowed:ok']);
      // A live item again: the next version restores into it as before.
      await expectRestored(p, s, { toVersion: 2 }, PAIR, 'v2');

      await p.destroy();
      const q = await boot(p.dir, environmentId);
      await q.protocol.loadMetaFromDb();
      expect(await servedOn(q, s)).toEqual([`${s.key[PAIR]}:v2`]);
    }, 60_000);

    it('two packages held the name: a version goes back to the package it records, and only there', async () => {
      const p = await deleted();
      await save(p, s, PARTNER, 'partner v4');
      await save(p, s, PAIR, 'v5');
      // Two holders: refused naming both.
      const both = await expectRefused(p, s, {}, 'RESOURCE_CONFLICT', 409);
      expect(both.message).toContain(PAIR);
      expect(both.message).toContain(PARTNER);
      // One holder left: the other's version is not its own.
      await remove(p, s, PARTNER);
      const other = await expectRefused(p, s, { toVersion: 4 }, 'VERSION_NOT_FOUND', 404);
      expect(other.message).toContain(PARTNER);
      // None left: each version to its own package.
      await remove(p, s, PAIR);
      await expectRestored(p, s, { toVersion: 4 }, PARTNER, 'partner v4');
      await expectRefused(p, s, {}, 'VERSION_NOT_FOUND', 404);
      await remove(p, s, PARTNER);
      await expectRestored(p, s, {}, PAIR, 'v1');
    }, 60_000);

    it('its package uninstalled since: refused naming it; installed again, the same rollback restores it', async () => {
      const p = await deleted();
      await p.protocol.deletePackage({ packageId: PAIR });
      const answer = await expectRefused(p, s, {}, 'WRITABLE_PACKAGE_REQUIRED', 422);
      expect(answer.message).toContain(PAIR);
      await installPair(p);
      await expectRestored(p, s, {}, PAIR, 'v1');
    }, 60_000);

    it('its package disabled since: refused with the enable as the remedy and no package id, as the request names none; enabled again, the same rollback restores it', async () => {
      const p = await deleted();
      p.engine.registry.disablePackage(PAIR);
      const answer = await expectRefused(p, s, {}, 'RESOURCE_CONFLICT', 409);
      expect(answer.message).toContain('belongs to a disabled package');
      expect(answer.message).toContain('PATCH /api/v1/packages/:id/enable');
      expect(JSON.stringify(answer)).not.toContain(PAIR);
      p.engine.registry.enablePackage(PAIR);
      await expectRestored(p, s, {}, PAIR, 'v1');
    }, 60_000);

    it('its package read-only since: refused naming it', async () => {
      const p = await deleted();
      p.engine.manifests.set(PAIR, { id: PAIR, name: 'crm_custom', version: '1.0.0', type: 'app', namespace: 'crm_custom' });
      const answer = await expectRefused(p, s, {}, 'WRITABLE_PACKAGE_REQUIRED', 422);
      expect(answer.message).toContain(PAIR);
    }, 60_000);

    it('recorded for the organization customization package, which takes no extension of an app\'s item: refused', async () => {
      const p = await deleted();
      await p.protocol.ensureOrganizationCustomizationPackage({});
      await p.engine.update('sys_metadata_history', { package_id: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID }, { where: { type: s.type, name: s.name }, multi: true, context: { isSystem: true } });
      // It takes an extension of Users and Organizations (objectstack#44447), so
      // the app's object is refused by the body; a picklist, by the type.
      if (s.type === 'object_extension') await expectRefused(p, s, {}, 'VALIDATION_ERROR', 400);
      else await expectRefused(p, s, {}, 'WRITABLE_PACKAGE_REQUIRED', 422);
    }, 60_000);

    it('the package refuses the body now (it dropped the dependency that reaches the app): that refusal is the answer', async () => {
      const p = await deleted();
      await save(p, s, PARTNER, 'partner v4');
      await remove(p, s, PARTNER);
      await p.protocol.installPackage({ manifest: { id: PARTNER, name: 'partner', version: '1.0.1', type: 'app', namespace: 'partner' }, overwrite: true });
      const answer = await expectRefused(p, s, { toVersion: 4 }, 'VALIDATION_ERROR', 400);
      expect(answer.message).toContain(`in package '${PARTNER}'`);
    }, 60_000);

    it('a version that records no package: refused as before', async () => {
      const p = await deleted();
      await p.engine.update('sys_metadata_history', { package_id: null }, { where: { type: s.type, name: s.name }, multi: true, context: { isSystem: true } });
      await expectRefused(p, s, {}, 'VALIDATION_ERROR', 400);
    }, 60_000);

    it('naming a package, and the delete\'s own version: refused as before', async () => {
      const p = await deleted();
      await expectRefused(p, s, { packageId: PAIR }, 'VALIDATION_ERROR', 400);
      await expectRefused(p, s, { toVersion: 3 }, 'VERSION_NOT_RESTORABLE', 409);
    }, 60_000);
  });
}
