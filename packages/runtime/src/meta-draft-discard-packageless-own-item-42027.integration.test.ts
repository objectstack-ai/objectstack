// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A draft discard naming no package, of a name another namespace's package
 * ships, where a package holds its OWN stored item of that name plus a draft.
 *
 * Package `crm` (namespace `crm`) ships page X in code. Package `hr`
 * (namespace `hr`) holds its own active page X and a draft of it. The draft
 * read of X naming no package answers `409 RESOURCE_CONFLICT` (two holders:
 * the own-item holders judgment, `ownItemHoldersRefusal`, which reads the
 * active rows for the draft read too). The draft discard naming no package
 * asks the same question.
 *
 * ## FROM (measured on `main` 77bccc92 over this file's composition)
 *
 * On a kernel bound to an environment, the discard answered `200` and
 * removed hr's draft while the draft read refused: the own-item judgment ran
 * for the active delete alone (#41357), and the registry-only judgment the
 * discard kept never sees hr's row there. The kernel with no environment
 * answered `409` already.
 *
 * ## TO (pinned here)
 *
 * The draft discard naming no package answers `409 RESOURCE_CONFLICT` naming
 * both packages in both kernels, and hr's active row and draft stay.
 *
 * ## CONTROLs
 *
 *  - the draft discard naming hr removes hr's draft, and its active row stays;
 *  - a draft discard naming no package where hr alone holds the name (nothing
 *    ships it) removes hr's draft, as before.
 *
 * ## The composition
 *
 * The harness of `meta-delete-packageless-own-item-41357.integration.test.ts`:
 * a REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the
 * REAL `PackageServicePlugin` and the REAL `ObjectStackProtocolImplementation`.
 * hr's active page and its draft are saved through the protocol's
 * `saveMetaItem`; the discard calls `deleteMetaItem` with `state: 'draft'`.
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
} from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
import { HttpDispatcher } from './http-dispatcher.js';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';
import { loadDisabledPackageIds } from './package-state-store.js';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
const PLATFORM_PKG = 'com.objectstack.platform';
const ENV = 'platform';
const ORG = 'org_acme';
const X = 'qa_shared_x';

/** A signed-in admin acting in an organization. */
const CALLER: any = {
  request: {},
  environmentId: ENV,
  executionContext: {
    userId: 'u_admin',
    isSystem: false,
    systemPermissions: ['manage_metadata', 'studio.access'],
    tenantId: ORG,
  },
};

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const envSnapshot = { OS_HOME: process.env.OS_HOME };
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-42027-home-'));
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
 * One process over the database in `dir`. [#31186] `opts.audit` composes an
 * `audit` service slot, and `opts.protocolEnvironmentId` binds the protocol to
 * an environment, as a per-environment kernel does.
 */
async function boot(dir: string, opts: { audit?: unknown; protocolEnvironmentId?: string } = {}) {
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
  if (opts.audit !== undefined) services.set('audit', opts.audit);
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
  const get = (name: string) => services.get(name) ?? null;
  const dispatcher = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) } as any);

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
    dispatcher,
    destroy,
    async call(method: string, path: string, caller: any = CALLER) {
      const res = await dispatcher.handlePackages(path, method, undefined, {}, caller);
      const body = JSON.parse(JSON.stringify(res.response?.body ?? null));
      return { status: res.response?.status ?? 0, code: body?.error?.code as string | undefined, body };
    },
    /** `TYPE/NAME@PACKAGE` of every stored row of `where`. */
    async metadataRows(where: Record<string, string>) {
      const rows = (await engine.find('sys_metadata', { where })) as any[];
      return rows.map((r) => `${r.type}/${r.name}@${r.package_id}`).sort();
    },
  };
}


function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-42027-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Row = Record<string, any>;
type Order = 'shipped first' | 'shipped last';
type Kernel = 'environment kernel' | 'kernel with no environment';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const KERNELS: ReadonlyArray<readonly [Kernel, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

const PAGE_BODY: Row = { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] };
const bodyOf = (label: string): Row => ({ ...((getMetadataCreateSeed('page') as Row | undefined) ?? {}), ...PAGE_BODY, name: X, label });

/**
 * crm and hr installed through the protocol; crm's page X registered in code
 * before hr installs (`shipped first`), after hr holds its rows (`shipped
 * last`), or not at all (`shipped by nobody`); hr's active page X and a draft
 * of it saved through the door.
 */
async function composition(order: Order | 'shipped by nobody', environmentId: string | undefined) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const ship = () => p.engine.registry.registerItem('page' as any, bodyOf('Shipped by crm') as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
  await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  await install(HR, 'hr');
  await (p.protocol as any).saveMetaItem({ type: 'page', name: X, item: bodyOf('hr own'), packageId: HR });
  await (p.protocol as any).saveMetaItem({ type: 'page', name: X, item: bodyOf('hr own (draft)'), packageId: HR, mode: 'draft' });
  if (order === 'shipped last') ship();
  expect(await rowsOf(p), 'precondition: hr holds its own page X and a draft of it').toEqual([`active@${HR}`, `draft@${HR}`]);
  return p;
}

/** `STATE@PACKAGE` of every stored row of page X. */
async function rowsOf(p: Awaited<ReturnType<typeof boot>>): Promise<string[]> {
  const rows = (await p.engine.find('sys_metadata', { where: { type: 'page', name: X } })) as any[];
  return rows.map((r) => `${r.state}@${r.package_id}`).sort();
}

/** The answer: a receipt's `success`, or a refusal's `code`, `status` and `message`. */
type Answer = { success?: unknown; code?: unknown; status?: unknown; message?: string };
const settle = (run: Promise<unknown>): Promise<Answer> => run.then(
  (ok: any) => ({ success: ok?.success }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

function expectRefusedNamingBoth(answer: Answer) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.message).toContain(CRM);
  expect(answer.message).toContain(HR);
}

describe('a page draft discard naming no package, beside another namespace\'s shipped page, is refused naming both packages, as the draft read is', () => {
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      it(`${kernel} · ${order}: the draft read and the draft discard both answer 409 naming crm and hr, hr's rows stay`, async () => {
        const p = await composition(order, environmentId);

        const read = await settle((p.protocol as any).getMetaItem({ type: 'page', name: X, state: 'draft' }));
        expectRefusedNamingBoth(read);

        const discard = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X, state: 'draft' }));
        expectRefusedNamingBoth(discard);
        expect(await rowsOf(p)).toEqual([`active@${HR}`, `draft@${HR}`]);
      }, 60_000);
    }
  }
});

describe('CONTROL: the draft discard naming hr removes hr\'s draft, its active page stays', () => {
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      it(`${kernel} · ${order}: success, hr's draft gone`, async () => {
        const p = await composition(order, environmentId);

        const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X, state: 'draft', packageId: HR }));

        expect(answer).toMatchObject({ success: true });
        expect(await rowsOf(p)).toEqual([`active@${HR}`]);
      }, 60_000);
    }
  }
});

describe('CONTROL: a draft discard naming no package where hr alone holds the name removes hr\'s draft, as before', () => {
  for (const [kernel, environmentId] of KERNELS) {
    it(`${kernel} · nothing ships X: success, hr's draft gone, its active page stays`, async () => {
      const p = await composition('shipped by nobody', environmentId);

      const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X, state: 'draft' }));

      expect(answer).toMatchObject({ success: true });
      expect(await rowsOf(p)).toEqual([`active@${HR}`]);
    }, 60_000);
  }
});
