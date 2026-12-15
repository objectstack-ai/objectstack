// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `DELETE /api/v1/packages/:id` of a package whose own item X of a sealed
 * package-scoped type shares its name with an item another namespace ships.
 *
 * Package `crm` (namespace `crm`) ships X in code. Package `hr` (namespace
 * `hr`) holds its own stored rows X and Y. An administrator uninstalls `hr`.
 *
 * ## FROM (measured on the commit before the own-item write side landed)
 *
 * Over this file's composition, a `flow` X: the door answered `400
 * PACKAGE_DELETE_PARTIAL` ("Deleting com.qa.hr left 1 item(s) behind.", X
 * failed `NOT_OVERRIDABLE`), in both registration orders, on a kernel bound
 * to an environment and on one that is not. `hr`'s row Y went, its
 * `sys_packages` row went, and its row X stayed stored with no package; the
 * removal seal judged the name alone. A `page` X answered `200` there too.
 *
 * ## TO (pinned here, no product change)
 *
 * The uninstall verb's per-row delete asks the own-item verdict
 * (`protocol-own-package-item.ts`), so the same door answers `200`, removes
 * both of `hr`'s rows, `GET /packages/:id` answers `404`, and crm's X is the
 * one served: the dispatcher's metadata read of X answers crm's item. Each
 * case runs per type (`flow`, sealed with no overlay channel; `page`, whose
 * overlay merges), per registration order (crm's X before `hr` installs, and
 * after `hr` holds its rows), per kernel (bound to an environment, where the
 * removal seal runs, and not), and per way `hr`'s rows arrived (saved through
 * the door, and laid by the store then hydrated, as after a restart). The
 * protocol door is pinned per sealed type in plugin-security
 * `package-own-item-seal.test.ts`.
 *
 * ## CONTROLs: a delete of X that is not hr's own
 *
 * On a `flow` X, a delete naming no package and one naming `crm` answer what
 * they answered before (environment kernel: `403 NOT_OVERRIDABLE` both; a
 * kernel with no environment: `409 RESOURCE_CONFLICT` naming the way out, and
 * a receipt that deleted nothing). A delete naming `fin`, a listed package of
 * its own namespace holding no row X, deletes nothing and leaves hr's row.
 * The environment kernel refused it `403 NOT_OVERRIDABLE` before: the seal
 * judged the name, and now it judges fin's address, where fin holds no X. In
 * every control hr's row X stays and crm's X is unchanged.
 *
 * ## The composition
 *
 * The harness of `package-uninstall-store-refusal.integration.test.ts`: a
 * REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin` (`sys_packages`, the `package` service, hydration),
 * the REAL `ObjectStackProtocolImplementation` and the REAL `HttpDispatcher`.
 * crm's X is registered in code (`registerItem` with crm's id), as a code
 * package ships it. The controls call the protocol's `deleteMetaItem`, the
 * verb `DELETE /api/v1/meta/:type/:name` delegates to; that route lives in
 * `@objectstack/rest` and is not composed here.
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

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
/** A listed package of its own namespace that holds no row X. */
const FIN = 'com.qa.fin';
const PLATFORM_PKG = 'com.objectstack.platform';
const ENV = 'platform';
const ORG = 'org_acme';
const X = 'qa_shared_x';
const Y = 'qa_hr_only_y';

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
  home = mkdtempSync(join(tmpdir(), 'os-41308-home-'));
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
    async metadataRows(where: Record<string, unknown>) {
      const rows = (await engine.find('sys_metadata', { where, context: { isSystem: true } } as any)) as any[];
      return rows.map((r) => `${r.type}/${r.name}@${r.package_id}`).sort();
    },
  };
}

type Process = Awaited<ReturnType<typeof boot>>;

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-41308-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Kind = 'flow' | 'page';
type Order = 'shipped first' | 'shipped last';
type Setup = 'saved through the door' | 'laid by the store, then hydrated';
type Kernel = 'environment kernel' | 'kernel with no environment';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const SETUPS: readonly Setup[] = ['saved through the door', 'laid by the store, then hydrated'];
const KERNELS: ReadonlyArray<readonly [Kernel, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

const BODY: Record<Kind, Record<string, unknown>> = {
  flow: { type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }], edges: [{ id: 'e1', source: 'start', target: 'end' }] },
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
};
const bodyOf = (type: Kind, name: string, label: string) => ({ ...BODY[type], name, label });

/**
 * crm, hr and fin installed through the protocol; crm's X registered in code
 * before hr installs (`shipped first`) or after hr holds its rows (`shipped
 * last`); hr's rows X and Y arrive per `setup`.
 */
async function composition(type: Kind, order: Order, setup: Setup, environmentId: string | undefined) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const ship = () => p.engine.registry.registerItem(type as any, bodyOf(type, X, 'Shipped by crm') as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
  await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  await install(HR, 'hr');
  await install(FIN, 'fin');
  for (const name of [X, Y]) {
    if (setup === 'saved through the door') {
      await (p.protocol as any).saveMetaItem({ type, name, item: bodyOf(type, name, 'hr own'), packageId: HR });
    } else {
      await (p.engine as any).insert('sys_metadata', {
        type, name, package_id: HR, metadata: JSON.stringify(bodyOf(type, name, 'hr own')), state: 'active', version: 1,
      }, { context: { isSystem: true } });
    }
  }
  if (setup !== 'saved through the door') await (p.protocol as any).loadMetaFromDb();
  if (order === 'shipped last') ship();
  expect(await p.metadataRows({ package_id: HR }), 'precondition: hr holds its own X and Y').toEqual([`${type}/${X}@${HR}`, `${type}/${Y}@${HR}`].sort());
  return p;
}

/** The dispatcher's metadata read of X naming no package: `[status, label]`. */
async function servedX(p: Process, type: Kind) {
  const res = await p.dispatcher.handleMetadata(`/${type}/${X}`, CALLER, 'GET');
  return [res.response?.status, (res.response?.body as any)?.data?.item?.label];
}

const crmShipped = (p: Process, type: Kind) => (p.engine.registry.getArtifactItem(type, X, CRM) as { label?: string } | undefined)?.label;

describe('DELETE /api/v1/packages/:id removes the package\'s own X beside another namespace\'s shipped X', () => {
  for (const [kernel, environmentId] of KERNELS) {
    for (const type of ['flow', 'page'] as const) {
      for (const order of ORDERS) {
        for (const setup of SETUPS) {
          it(`${kernel} · ${type} · ${order} · hr's rows ${setup}: 200, hr's X and Y gone, 404 after, crm's X served (FROM 400 PACKAGE_DELETE_PARTIAL on flow)`, async () => {
            const p = await composition(type, order, setup, environmentId);

            const answer = await p.call('DELETE', `/${HR}`);

            expect({ status: answer.status, code: answer.code }, JSON.stringify(answer.body)).toEqual({ status: 200, code: undefined });
            expect(answer.body?.data).toMatchObject({ packageId: HR, success: true, registryRemoved: true });
            expect(answer.body?.data?.persisted?.failed).toEqual([]);
            expect((answer.body?.data?.persisted?.deleted as any[]).map((d) => d.name).sort()).toEqual([X, Y].sort());
            expect(await p.metadataRows({ package_id: HR })).toEqual([]);
            expect((await p.call('GET', `/${HR}`)).status).toBe(404);
            expect(await servedX(p, type)).toEqual([200, 'Shipped by crm']);
            expect(crmShipped(p, type)).toBe('Shipped by crm');
          }, 60_000);
        }
      }
    }
  }
});

/**
 * The deletes of X that are not hr's own, on the sealed type with no overlay
 * channel. Each leaves hr's row X stored and crm's X unchanged; the
 * envelope (`code`, `status`) or the receipt is what each answered before,
 * except `fin`'s on the environment kernel (see the file docblock).
 */
describe('CONTROL: a delete of X naming no package, naming crm, or naming a package holding no X removes nothing', () => {
  const settle = (run: Promise<unknown>) => run.then(
    (ok: any) => ({ success: ok?.success, reset: ok?.reset }),
    (err: any) => ({ code: err?.code, status: err?.status }),
  );
  const EXPECTED: Record<Kernel, Record<'no package' | 'crm' | 'fin', Record<string, unknown>>> = {
    'environment kernel': {
      'no package': { code: 'NOT_OVERRIDABLE', status: 403 },
      crm: { code: 'NOT_OVERRIDABLE', status: 403 },
      fin: { success: true, reset: false },
    },
    'kernel with no environment': {
      'no package': { code: 'RESOURCE_CONFLICT', status: 409 },
      crm: { success: true, reset: false },
      fin: { success: true, reset: false },
    },
  };
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      for (const [label, packageId] of [['no package', undefined], ['crm', CRM], ['fin', FIN]] as const) {
        it(`${kernel} · flow · ${order} · naming ${label}: ${JSON.stringify(EXPECTED[kernel][label])}, hr's X stays, crm's X unchanged`, async () => {
          const p = await composition('flow', order, 'saved through the door', environmentId);

          const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'flow', name: X, ...(packageId ? { packageId } : {}) }));

          expect(answer).toEqual(EXPECTED[kernel][label]);
          expect(await p.metadataRows({ name: X })).toEqual([`flow/${X}@${HR}`]);
          expect(crmShipped(p, 'flow')).toBe('Shipped by crm');
        }, 60_000);
      }
    }
  }
});
