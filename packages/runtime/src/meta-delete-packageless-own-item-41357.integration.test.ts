// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A metadata delete naming no package, of a name another namespace's package
 * ships, where a package holds its OWN stored item of that name.
 *
 * Package `crm` (namespace `crm`) ships X in code. Package `hr` (namespace
 * `hr`) holds its own stored row X. The read of X naming no package answers
 * `409 RESOURCE_CONFLICT` (two holders, name the package: the own-item
 * holders judgment, `ownItemHoldersRefusal`). The delete naming no package
 * asks the same question.
 *
 * ## FROM (measured on `main` 8ad74a96 over this file's composition)
 *
 * On a kernel bound to an environment whose registry does not take its
 * stored rows, hr's row saved through the door is never registered, so the
 * delete's holder judgment (the registry's `resolveItem` naming no package)
 * counted crm alone: the delete answered `200` with `reset: true` and
 * removed hr's row, in both registration orders, while the read refused.
 * Every type the own-item verdict judges among the overlay-capable types
 * answered so (`page`, `app`, `dataset`, `book`, `permission`, `tool`,
 * `skill`, `ai_context`, `knowledge_source`). Every other cell (a kernel
 * with no environment, or hr's row laid by the store and hydrated) answered
 * `409` already.
 *
 * ## TO (pinned here)
 *
 * The delete naming no package answers `409 RESOURCE_CONFLICT` naming both
 * packages in every cell, and hr's row stays.
 *
 * ## CONTROLs
 *
 *  - the delete naming hr removes hr's row in every page cell;
 *  - a delete naming no package where hr alone holds the name (nothing
 *    ships it) removes hr's row, as before;
 *  - a flow X answers as before: `403 NOT_OVERRIDABLE` on the environment
 *    kernel, `409 RESOURCE_CONFLICT` on the kernel with no environment.
 *
 * ## The composition
 *
 * The harness of `package-uninstall-own-item-41308.integration.test.ts`: a
 * REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the REAL
 * `PackageServicePlugin`, the REAL `ObjectStackProtocolImplementation` and
 * the REAL `HttpDispatcher`. crm's X is registered in code (`registerItem`
 * with crm's id). The deletes call the protocol's `deleteMetaItem`, the verb
 * `DELETE /api/v1/meta/:type/:name` delegates to.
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
import { RestServer } from '@objectstack/rest';
import { HttpDispatcher } from './http-dispatcher.js';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import { ENVIRONMENT_HISTORY_MARK } from '@objectstack/metadata';
import { loadDisabledPackageIds } from './package-state-store.js';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { PACKAGE_SCOPED_TYPES } from '@objectstack/metadata-core';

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
  home = mkdtempSync(join(tmpdir(), 'os-41357-home-'));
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
  const dir = mkdtempSync(join(tmpdir(), 'os-41357-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Row = Record<string, any>;
type Order = 'shipped first' | 'shipped last';
type Setup = 'saved through the door' | 'laid by the store, then hydrated';
type Kernel = 'environment kernel' | 'kernel with no environment';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const SETUPS: readonly Setup[] = ['saved through the door', 'laid by the store, then hydrated'];
const KERNELS: ReadonlyArray<readonly [Kernel, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

/**
 * The overlay-capable types (`supportsOverlay`) whose items the own-item
 * verdict judges: package-scoped, not opened to an environment overlay,
 * authorable at runtime. Derived, as the protocol derives them.
 */
const REGISTRY = DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; supportsOverlay?: boolean; allowEnvironmentOverlay?: boolean; allowRuntimeCreate?: boolean }>;
const OWN_ITEM_OVERLAY_TYPES: readonly string[] = REGISTRY
  .filter((entry) => entry.supportsOverlay === true && entry.allowEnvironmentOverlay !== true && entry.allowRuntimeCreate === true
    && (PACKAGE_SCOPED_TYPES as readonly string[]).includes(entry.type))
  .map((entry) => entry.type);

/** A spec-valid body per type, over the create seed where the type has one. */
const BODY: Record<string, Row> = {
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
  dataset: { object: 'sys_user', dimensions: [], measures: [] },
  book: { groups: [] },
  permission: { objects: {} },
  tool: { description: 'p', parameters: {}, binding: { type: 'flow', name: 'qa_probe_flow' }, effect: 'write' },
  skill: { description: 'p', instructions: 'do it', tools: [] },
  ai_context: { object: 'sys_user', fields: ['name'] },
  knowledge_source: { source: { kind: 'object', object: 'hr_kb', content: ['title'] } },
  flow: { type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }], edges: [{ id: 'e1', source: 'start', target: 'end' }] },
};
const bodyOf = (type: string, name: string, label: string): Row => ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(BODY[type] ?? {}), name, label });

/**
 * crm and hr installed through the protocol; crm's X registered in code
 * before hr installs (`shipped first`), after hr holds its row (`shipped
 * last`), or not at all (`shipped by nobody`); hr's row X arrives per `setup`.
 */
async function composition(type: string, order: Order | 'shipped by nobody', setup: Setup, environmentId: string | undefined) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const ship = () => p.engine.registry.registerItem(type as any, bodyOf(type, X, 'Shipped by crm') as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
  await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  await install(HR, 'hr');
  if (setup === 'saved through the door') {
    await (p.protocol as any).saveMetaItem({ type, name: X, item: bodyOf(type, X, 'hr own'), packageId: HR });
  } else {
    await (p.engine as any).insert('sys_metadata', {
      type, name: X, package_id: HR, metadata: JSON.stringify(bodyOf(type, X, 'hr own')), state: 'active', version: 1,
    }, { context: { isSystem: true } });
    await (p.protocol as any).loadMetaFromDb();
  }
  if (order === 'shipped last') ship();
  expect(await p.metadataRows({ name: X }), 'precondition: hr holds its own X').toEqual([`${type}/${X}@${HR}`]);
  return p;
}

/** The delete's answer: a receipt's `success` and `reset`, or a refusal's `code`, `status` and `message`. */
type Answer = { success?: unknown; reset?: unknown; code?: unknown; status?: unknown; message?: string };
const settle = (run: Promise<unknown>): Promise<Answer> => run.then(
  (ok: any) => ({ success: ok?.success, reset: ok?.reset }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** The refusal naming both holders: the envelope, and each package named in its message. */
function expectRefusedNamingBoth(answer: Answer) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.message).toContain(CRM);
  expect(answer.message).toContain(HR);
}

describe('a page delete naming no package, beside another namespace\'s shipped page, is refused naming both packages', () => {
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      for (const setup of SETUPS) {
        it(`${kernel} · ${order} · hr's row ${setup}: 409 RESOURCE_CONFLICT naming crm and hr, hr's row stays`, async () => {
          const p = await composition('page', order, setup, environmentId);

          const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X }));

          expectRefusedNamingBoth(answer);
          expect(await p.metadataRows({ name: X })).toEqual([`page/${X}@${HR}`]);
        }, 60_000);
      }
    }
  }
});

describe('every other overlay-capable type the own-item verdict judges answers as page does', () => {
  it('the derived set is not empty and holds page beside other types (a derivation that went empty would pin nothing)', () => {
    expect(OWN_ITEM_OVERLAY_TYPES).toContain('page');
    expect(OWN_ITEM_OVERLAY_TYPES.length).toBeGreaterThan(1);
  });
  // The cells that removed the row on `main` (see the file docblock); the
  // other six answered 409 already, as page's table above pins.
  for (const type of OWN_ITEM_OVERLAY_TYPES.filter((t) => t !== 'page')) {
    for (const order of ORDERS) {
      it(`${type} · environment kernel · ${order} · hr's row saved through the door: 409 naming crm and hr, hr's row stays`, async () => {
        const p = await composition(type, order, 'saved through the door', 'env_qa');

        const answer = await settle((p.protocol as any).deleteMetaItem({ type, name: X }));

        expectRefusedNamingBoth(answer);
        expect(await p.metadataRows({ name: X })).toEqual([`${type}/${X}@${HR}`]);
      }, 60_000);
    }
  }
});

describe('CONTROL: the delete naming hr removes hr\'s page in every cell', () => {
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      for (const setup of SETUPS) {
        it(`${kernel} · ${order} · hr's row ${setup}: success, hr's row gone`, async () => {
          const p = await composition('page', order, setup, environmentId);

          const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X, packageId: HR }));

          expect(answer).toMatchObject({ success: true });
          expect(await p.metadataRows({ name: X })).toEqual([]);
        }, 60_000);
      }
    }
  }
});

describe('CONTROL: a page delete naming no package where hr alone holds the name removes hr\'s row, as before', () => {
  for (const [kernel, environmentId] of KERNELS) {
    it(`${kernel} · nothing ships X · hr's row saved through the door: success, hr's row gone`, async () => {
      const p = await composition('page', 'shipped by nobody', 'saved through the door', environmentId);

      const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'page', name: X }));

      expect(answer).toEqual({ success: true, reset: true });
      expect(await p.metadataRows({ name: X })).toEqual([]);
    }, 60_000);
  }
});

describe('CONTROL: a flow delete naming no package answers as before', () => {
  const EXPECTED: Record<Kernel, { code: string; status: number }> = {
    'environment kernel': { code: 'NOT_OVERRIDABLE', status: 403 },
    'kernel with no environment': { code: 'RESOURCE_CONFLICT', status: 409 },
  };
  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      for (const setup of SETUPS) {
        it(`${kernel} · ${order} · hr's row ${setup}: ${EXPECTED[kernel].status} ${EXPECTED[kernel].code}, hr's row stays`, async () => {
          const p = await composition('flow', order, setup, environmentId);

          const answer = await settle((p.protocol as any).deleteMetaItem({ type: 'flow', name: X }));

          expect({ code: answer.code, status: answer.status }).toEqual(EXPECTED[kernel]);
          expect(await p.metadataRows({ name: X })).toEqual([`flow/${X}@${HR}`]);
        }, 60_000);
      }
    }
  }
});

/**
 * [#42012] The package-scoped types that open an environment overlay
 * (`dashboard`, `report`, `email_template`) answer as page does.
 *
 * ## FROM (measured on `main` 13a9a5f8 over this file's composition)
 *
 * The own-item holders judgment left these types out, and the registry
 * counted hr's row as a holder only when it was laid before crm's X
 * registered. So the same state answered by registration order: crm's X
 * registered first, the read naming no package served crm's item and the
 * delete naming no package answered `200` with `reset: true` and removed
 * hr's row; registered last, both answered `409` (on the environment kernel
 * with hr's row saved through the door, the read served and the delete
 * removed in both orders).
 *
 * ## TO (pinned here)
 *
 * The read and the delete naming no package answer `409 RESOURCE_CONFLICT`
 * naming both packages in every cell, and hr's row stays.
 *
 * ## CONTROLs
 *
 *  - the read naming hr serves hr's item, the read naming crm crm's, and the
 *    delete naming hr removes hr's row;
 *  - a delete naming no package where hr alone holds the name removes hr's
 *    row, as before;
 *  - crm's own customization of X (a row bound to crm) and the
 *    environment's overlay of X (a package-unbound row) are no second
 *    holder: the read naming no package serves it, and the delete naming
 *    no package removes it.
 */
const OVERLAY_TYPES: readonly string[] = REGISTRY
  .filter((entry) => entry.allowEnvironmentOverlay === true && (PACKAGE_SCOPED_TYPES as readonly string[]).includes(entry.type))
  .map((entry) => entry.type);
const OVERLAY_BODY: Record<string, Row> = {
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
};
const overlayBodyOf = (type: string, label: string): Row => ({ ...bodyOf(type, X, label), ...(OVERLAY_BODY[type] ?? {}) });

/** {@link composition} with {@link overlayBodyOf}'s bodies. */
async function overlayComposition(type: string, order: Order | 'shipped by nobody', setup: Setup, environmentId: string | undefined) {
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const ship = () => p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
  await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  await install(HR, 'hr');
  if (setup === 'saved through the door') {
    await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'hr own'), packageId: HR });
  } else {
    await (p.engine as any).insert('sys_metadata', {
      type, name: X, package_id: HR, metadata: JSON.stringify(overlayBodyOf(type, 'hr own')), state: 'active', version: 1,
    }, { context: { isSystem: true } });
    await (p.protocol as any).loadMetaFromDb();
  }
  if (order === 'shipped last') ship();
  expect(await p.metadataRows({ name: X }), 'precondition: hr holds its own X').toEqual([`${type}/${X}@${HR}`]);
  return p;
}

/** The read's answer: the served item's label and package, or a refusal's `code`, `status` and `message`. */
const settleRead = (run: Promise<unknown>): Promise<Answer & { label?: unknown; packageId?: unknown }> => run.then(
  (ok: any) => ({ label: ok?.item?.label, packageId: ok?.item?._packageId }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

describe('[#42012] a dashboard, report or email_template read or delete naming no package, beside another namespace\'s shipped item, is refused naming both packages in every registration order', () => {
  it('the derived set is exactly the package-scoped types that open an environment overlay (a derivation that went empty would pin nothing)', () => {
    expect([...OVERLAY_TYPES].sort()).toEqual(['dashboard', 'email_template', 'report']);
  });
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        for (const setup of SETUPS) {
          it(`${type} · ${kernel} · ${order} · hr's row ${setup}: read and delete 409 naming crm and hr, hr's row stays`, async () => {
            const p = await overlayComposition(type, order, setup, environmentId);

            expectRefusedNamingBoth(await settleRead((p.protocol as any).getMetaItem({ type, name: X })));
            expectRefusedNamingBoth(await settle((p.protocol as any).deleteMetaItem({ type, name: X })));
            expect(await p.metadataRows({ name: X })).toEqual([`${type}/${X}@${HR}`]);
          }, 60_000);
        }
      }
    }
  }
});

describe('[#42012] CONTROL: naming the package reads and deletes that package\'s item, for the overlay types', () => {
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order} · hr's row saved through the door: ?package=hr serves hr's, ?package=crm crm's, delete naming hr removes hr's row`, async () => {
          const p = await overlayComposition(type, order, 'saved through the door', environmentId);

          expect(await settleRead((p.protocol as any).getMetaItem({ type, name: X, packageId: HR }))).toMatchObject({ label: 'hr own' });
          expect(await settleRead((p.protocol as any).getMetaItem({ type, name: X, packageId: CRM }))).toMatchObject({ label: 'Shipped by crm' });
          expect(await settle((p.protocol as any).deleteMetaItem({ type, name: X, packageId: HR }))).toMatchObject({ success: true });
          expect(await p.metadataRows({ name: X })).toEqual([]);
        }, 60_000);
      }
    }
  }
});

describe('[#42012] CONTROL: an overlay-type delete naming no package where hr alone holds the name removes hr\'s row, as before', () => {
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      it(`${type} · ${kernel} · nothing ships X: success, hr's row gone`, async () => {
        const p = await overlayComposition(type, 'shipped by nobody', 'saved through the door', environmentId);

        expect(await settle((p.protocol as any).deleteMetaItem({ type, name: X }))).toEqual({ success: true, reset: true });
        expect(await p.metadataRows({ name: X })).toEqual([]);
      }, 60_000);
    }
  }
});

describe('[#42012] CONTROL: crm\'s customization and the environment\'s overlay of a shipped overlay-type item are no second holder: the bare read serves it and the bare delete removes it', () => {
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const [row, packageId] of [['crm\'s customization (bound to crm)', CRM], ['the environment\'s overlay (package-unbound)', undefined]] as const) {
        it(`${type} · ${kernel} · ${row}: the read naming no package serves it`, async () => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          await p.protocol.installPackage({ manifest: { id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' } } as any);
          p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
          await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'customized'), ...(packageId ? { packageId } : {}) });

          expect(await settleRead((p.protocol as any).getMetaItem({ type, name: X }))).toMatchObject({ label: 'customized' });
        }, 60_000);
        it(`${type} · ${kernel} · ${row}: the delete naming no package removes it (success, reset), the row gone`, async () => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          await p.protocol.installPackage({ manifest: { id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' } } as any);
          p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
          await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'customized'), ...(packageId ? { packageId } : {}) });
          expect(await p.metadataRows({ name: X }), 'precondition: the customization row is stored').toHaveLength(1);

          expect(await settle((p.protocol as any).deleteMetaItem({ type, name: X }))).toEqual({ success: true, reset: true });
          expect(await p.metadataRows({ name: X })).toEqual([]);
        }, 60_000);
      }
    }
  }
});

/** A meta route's answer through the dispatcher: status, error code, and the served body's label. */
async function routeAnswer(p: Awaited<ReturnType<typeof boot>>, path: string) {
  const res: any = await p.dispatcher.handleMetadata(path, CALLER, 'GET');
  const body = JSON.parse(JSON.stringify(res?.response?.body ?? null));
  return { status: res?.response?.status as number | undefined, code: body?.error?.code as string | undefined };
}

describe('[#42012] the other reads naming no package answer the same refusal for the overlay types', () => {
  // FROM (main 13a9a5f8, shipped first, hr's row saved through the door):
  // the execution read served crm's item, `/layers` answered 200 with crm's
  // code layer, and `/published` answered 404 over this harness (it composes
  // no metadata service).
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      it(`${type} · ${kernel} · shipped first · hr's row saved through the door: the execution read, /layers and /published refuse 409`, async () => {
        const p = await overlayComposition(type, 'shipped first', 'saved through the door', environmentId);

        expectRefusedNamingBoth(await settleRead((p.protocol as any).getMetaItemForExecution({ type, name: X })));
        expect(await routeAnswer(p, `/${type}/${X}/layers`)).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(await routeAnswer(p, `/${type}/${X}/published`)).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(await p.metadataRows({ name: X })).toEqual([`${type}/${X}@${HR}`]);
      }, 60_000);
    }
  }
});

describe('[#42012] the environment\'s overlay of a shipped overlay-type item beside another package\'s own item: refused, and removed once that package\'s item is', () => {
  // FROM (main 13a9a5f8): the read naming no package served the overlay, and
  // the delete naming no package answered 200 reset and removed hr's own row,
  // leaving the overlay. The delete naming crm answered success, `reset:
  // false`, and removed nothing, before and after (not this change's door;
  // the [#42323] tables below pin what it answers since).
  for (const type of OVERLAY_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order}: read and delete naming no package 409 naming crm and hr, both rows stay; delete naming hr, then the delete naming no package removes the overlay`, async () => {
          const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
          const ship = () => p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
          const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
          await install(CRM, 'crm');
          ship();
          await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'environment overlay') });
          await install(HR, 'hr');
          await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'hr own'), packageId: HR });
          if (order === 'shipped last') ship();
          const both = [`${type}/${X}@${HR}`, `${type}/${X}@null`];
          expect(await p.metadataRows({ name: X }), 'precondition: the overlay and hr\'s own row').toEqual(both);

          expectRefusedNamingBoth(await settleRead((p.protocol as any).getMetaItem({ type, name: X })));
          expectRefusedNamingBoth(await settle((p.protocol as any).deleteMetaItem({ type, name: X })));
          expect(await p.metadataRows({ name: X })).toEqual(both);

          expect(await settle((p.protocol as any).deleteMetaItem({ type, name: X, packageId: HR }))).toMatchObject({ success: true });
          expect(await p.metadataRows({ name: X })).toEqual([`${type}/${X}@null`]);
          expect(await settle((p.protocol as any).deleteMetaItem({ type, name: X }))).toEqual({ success: true, reset: true });
          expect(await p.metadataRows({ name: X })).toEqual([]);
        }, 60_000);
      }
    }
  }
});

/**
 * [#42323] The environment's own customization of crm's X (a package-unbound
 * row) beside hr's own stored X: a delete removes the row the read at the
 * same address serves, or removes nothing where that read serves another
 * item or refuses.
 *
 * ## FROM (main dd233996, `dashboard` and `report`, both kernels)
 *
 *  - The delete naming crm answered `success`, `reset: false` in every cell,
 *    also where the read naming crm served the environment's row.
 *  - The delete naming no package, with hr disabled, removed hr's row while
 *    the read naming no package served the environment's; enabling hr did not
 *    bring hr's item back.
 *
 * `shipped last` with hr enabled: crm registers X after hr's row is
 * registered, and the read naming crm refuses `409 RESOURCE_CONFLICT`. The
 * delete naming crm keeps its no-op there.
 */
const ENV_LABEL = 'environment overlay';
const SERVED_TYPES = ['dashboard', 'report'] as const;
type HrRow = 'enabled' | 'disabled' | 'none';

/** crm (`crmReadOnly`: a package the platform ships), the environment's row of X, and hr's own X per `hr`. */
async function environmentRowCell(type: string, order: Order, environmentId: string | undefined, hr: HrRow, opts: { crmReadOnly?: boolean } = {}) {
  // The package state store lives under OS_HOME: a disable must not outlive its case.
  process.env.OS_HOME = newDir();
  const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
  const pr = p.protocol as any;
  const ship = () => p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
  const install = (id: string, namespace: string) =>
    pr.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } });
  const store = async (label: string, packageId: string | null, state = 'active') => {
    await (p.engine as any).insert('sys_metadata', {
      type, name: X, package_id: packageId, metadata: JSON.stringify(overlayBodyOf(type, label)), state, version: 1,
    }, { context: { isSystem: true } });
  };
  // The install door refuses a read-only scope, so the registry takes that package as a code boot does.
  if (opts.crmReadOnly) p.engine.registry.installPackage({ id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm', scope: 'cloud' } as any, 'code');
  else await install(CRM, 'crm');
  if (order === 'shipped first') ship();
  // Laid by the store: a save naming no package is refused while nothing ships X (`shipped last`).
  await store(ENV_LABEL, null);
  await pr.loadMetaFromDb();
  if (hr !== 'none') {
    await install(HR, 'hr');
    await pr.saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'hr own'), packageId: HR });
  }
  if (order === 'shipped last') ship();
  const toggle = async (id: string, verb: 'enable' | 'disable') => {
    expect((await p.call('PATCH', `/${id}/${verb}`)).status, `${verb} ${id}`).toBe(200);
  };
  if (hr === 'disabled') await toggle(HR, 'disable');
  const rows = () => p.metadataRows({ name: X });
  expect(await rows(), 'precondition').toEqual(hr === 'none' ? [row(type, null)] : [row(type, HR), row(type, null)]);
  return {
    ...p, pr, rows, toggle, store,
    read: (packageId?: string, extra: Row = {}) => settleRead(pr.getMetaItem({ type, name: X, ...(packageId ? { packageId } : {}), ...extra })),
    del: (packageId?: string, extra: Row = {}) => settleReceipt(pr.deleteMetaItem({ type, name: X, ...(packageId ? { packageId } : {}), ...extra })),
  };
}
const row = (type: string, packageId: string | null) => `${type}/${X}@${packageId}`;
/** {@link settle}, with the receipt's `message`. */
const settleReceipt = (run: Promise<unknown>): Promise<Answer> => run.then(
  (ok: any) => ({ success: ok?.success, reset: ok?.reset, message: String(ok?.message) }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

describe('[#42323] a delete naming the shipping package removes the environment\'s customization exactly where the read naming it serves it', () => {
  for (const type of SERVED_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        for (const hr of ['enabled', 'disabled', 'none'] as const) {
          const refused = order === 'shipped last' && hr === 'enabled';
          it(`${type} · ${kernel} · ${order} · hr ${hr}: ${refused ? 'the read refuses 409 and nothing is deleted' : 'the read serves the environment\'s row and the delete removes it'}`, async () => {
            const p = await environmentRowCell(type, order, environmentId, hr);
            const before = await p.rows();
            const read = await p.read(CRM);
            const answer = await p.del(CRM);

            if (refused) {
              expect(read, 'the read naming crm').toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
              expect(answer).toMatchObject({ success: true, reset: false });
              expect(answer.message).toContain(`its row bound to package '${HR}'`);
              expect(answer.message).toContain('its package-less row');
              expect(await p.rows()).toEqual(before);
              return;
            }
            expect(read, 'the read naming crm').toEqual({ label: ENV_LABEL, packageId: CRM });
            expect(answer).toMatchObject({ success: true, reset: true });
            expect(answer.message).toContain('The environment\'s customization');
            expect(answer.message).toContain(CRM);
            // A disabled package's row is served by no read, so the receipt does not say it remains.
            expect(answer.message!.includes(HR)).toBe(hr === 'enabled');
            expect(await p.rows()).toEqual(before.filter((r) => r !== row(type, null)));
            expect(await p.read(CRM), 'the read after the delete').toEqual({ label: 'Shipped by crm', packageId: CRM });
            // Nothing is left to remove at crm's address: the second delete says so.
            expect(await p.del(CRM)).toMatchObject({ success: true, reset: false });
            expect(await p.rows()).toEqual(before.filter((r) => r !== row(type, null)));
          }, 60_000);
        }
      }
    }
  }
});

describe('[#42323] a delete naming no package never removes a disabled package\'s row where the read serves the environment\'s', () => {
  for (const type of SERVED_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order} · hr disabled: the environment's row goes, hr's stays and is served once hr is enabled`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'disabled');
          expect(await p.read(), 'the read naming no package').toMatchObject({ label: ENV_LABEL });

          const answer = await p.del();

          expect(answer).toMatchObject({ success: true, reset: true });
          expect(answer.message).not.toContain(HR);
          expect(await p.rows()).toEqual([row(type, HR)]);
          await p.toggle(HR, 'enable');
          expect(await p.read(HR), 'hr\'s item after the enable').toEqual({ label: 'hr own', packageId: HR });
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · ${order} · hr enabled: refused 409 naming crm and hr, both rows stay`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'enabled');
          expectRefusedNamingBoth(await p.del());
          expect(await p.rows()).toEqual([row(type, HR), row(type, null)]);
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · ${order} · crm disabled, hr enabled: the read serves hr's row, the delete naming no package removes it, the delete naming crm removes nothing`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'enabled');
          await p.toggle(CRM, 'disable');
          expect(await p.del(CRM)).toMatchObject({ success: true, reset: false });
          expect(await p.rows()).toEqual([row(type, HR), row(type, null)]);
          expect(await p.read(), 'the read naming no package').toEqual({ label: 'hr own', packageId: HR });
          expect(await p.del()).toMatchObject({ success: true, reset: true });
          expect(await p.rows()).toEqual([row(type, null)]);
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · ${order} · crm and hr disabled: refused with the enable as the remedy, the delete naming crm removes nothing`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'disabled');
          await p.toggle(CRM, 'disable');
          const answer = await p.del();
          expect(answer).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
          expect(answer.message).toMatch(/enable/i);
          expect(await p.del(CRM)).toMatchObject({ success: true, reset: false });
          expect(await p.rows()).toEqual([row(type, HR), row(type, null)]);
        }, 60_000);
      }
    }
  }
});

describe('[#42323] what follows the delete naming the shipping package acts on the environment\'s row, the one removed', () => {
  for (const [kernel, environmentId] of KERNELS) {
    it(`${kernel} · hr enabled: the tombstone and the mutation event name the package-unbound row, and hr's item is untouched`, async () => {
      const p = await environmentRowCell('dashboard', 'shipped first', environmentId, 'enabled');
      const events: Row[] = [];
      p.pr.onMetadataMutation((evt: Row) => { events.push(evt); });

      expect(await p.del(CRM, { actor: 'u_admin', message: 'reset' })).toMatchObject({ success: true, reset: true });

      const history = (await p.engine.find('sys_metadata_history', { where: { name: X } })) as any[];
      const tombstones = history.filter((h) => h.operation_type === 'delete');
      // [#42948] The history of a `dashboard` marks the environment's own row; it no longer leaves the column empty.
      expect(tombstones.map((h) => ({ package_id: h.package_id ?? null, change_note: h.change_note }))).toEqual([{ package_id: ENVIRONMENT_HISTORY_MARK, change_note: 'reset' }]);
      expect(events.map((e) => ({ state: e.state, packageId: e.packageId ?? null }))).toEqual([{ state: 'deleted', packageId: null }]);
      expect(await p.read(HR)).toEqual({ label: 'hr own', packageId: HR });
    }, 60_000);

    it(`${kernel} · no hr row: a version pins the environment's row, the one removed; another version is refused 409 and nothing is removed`, async () => {
      const p = await environmentRowCell('dashboard', 'shipped first', environmentId, 'none');
      // Saved over through the door, so the row carries the version a store insert has none of.
      await p.pr.saveMetaItem({ type: 'dashboard', name: X, item: overlayBodyOf('dashboard', ENV_LABEL) });
      // The version of the environment's row. The read naming crm serves none:
      // its `version` is of crm's own row, the one a save naming crm writes.
      expect((await p.pr.getMetaItem({ type: 'dashboard', name: X, packageId: CRM })).version).toBeNull();
      const served = await p.pr.getMetaItem({ type: 'dashboard', name: X });
      expect(typeof served.version, 'the read serves a version').toBe('string');

      expect(await p.del(CRM, { parentVersion: `${served.version}x` })).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
      expect(await p.rows()).toEqual([row('dashboard', null)]);
      expect(await p.del(CRM, { parentVersion: served.version })).toMatchObject({ success: true, reset: true });
      expect(await p.rows()).toEqual([]);
      // The registry is healed: the read naming no package serves crm's own item.
      expect(await p.read()).toEqual({ label: 'Shipped by crm', packageId: CRM });
    }, 60_000);
  }
});

describe('[#42323] the delete naming a package keeps its no-op where the read naming it does not serve the environment\'s row, or the row moves into the package\'s pair', () => {
  for (const type of SERVED_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      it(`${type} · ${kernel} · crm read-only (ADR-0146 D11): the delete naming no package is refused 403, the delete naming crm removes nothing`, async () => {
        const p = await environmentRowCell(type, 'shipped first', environmentId, 'none', { crmReadOnly: true });
        expect(await p.del()).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(await p.del(CRM)).toMatchObject({ success: true, reset: false });
        expect(await p.rows()).toEqual([row(type, null)]);
      }, 60_000);

      it(`${type} · ${kernel} · a package that does not ship X (installed, or not) removes nothing`, async () => {
        const p = await environmentRowCell(type, 'shipped first', environmentId, 'none');
        await p.pr.installPackage({ manifest: { id: HR, name: 'hr', version: '1.0.0', type: 'app', namespace: 'hr' } });
        for (const id of [HR, 'com.qa.nobody']) expect(await p.del(id), id).toMatchObject({ success: true, reset: false });
        expect(await p.rows()).toEqual([row(type, null)]);
      }, 60_000);
    }
  }

  for (const [kernel, environmentId] of KERNELS) {
    for (const order of ORDERS) {
      it(`page (sealed) · ${kernel} · ${order} · hr disabled: the delete naming crm removes nothing; the one naming no package removes the package-unbound leftover, never hr's page`, async () => {
        const p = await environmentRowCell('page', order, environmentId, 'disabled');
        expect(await p.del(CRM)).toMatchObject({ success: true, reset: false });
        expect(await p.rows()).toEqual([row('page', HR), row('page', null)]);
        expect(await p.del()).toMatchObject({ success: true, reset: true });
        expect(await p.rows()).toEqual([row('page', HR)]);
      }, 60_000);
    }
  }
});

describe('[#42323] a draft discard naming no package removes the environment\'s draft, never a disabled package\'s', () => {
  const drafts = async (p: Awaited<ReturnType<typeof boot>>) =>
    ((await p.engine.find('sys_metadata', { where: { name: X, state: 'draft' } })) as any[]).map((r) => r.package_id ?? null).sort();
  for (const type of SERVED_TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order} · hr disabled, both hold a draft: the environment's goes, hr's stays`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'disabled');
          await p.store('environment draft', null, 'draft');
          await p.store('hr draft', HR, 'draft');

          expect(await p.del(undefined, { state: 'draft' })).toMatchObject({ success: true, reset: true });

          expect(await drafts(p)).toEqual([HR]);
          expect(await p.metadataRows({ name: X, state: 'active' })).toEqual([row(type, HR), row(type, null)]);
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · ${order} · no hr row: the discard naming crm leaves the environment's draft, as the publish naming crm finds none`, async () => {
          const p = await environmentRowCell(type, order, environmentId, 'none');
          await p.store('environment draft', null, 'draft');
          expect(await p.del(CRM, { state: 'draft' })).toMatchObject({ success: true, reset: false });
          expect(await settle(p.pr.publishMetaItem({ type, name: X, packageId: CRM }))).toMatchObject({ code: 'NO_DRAFT', status: 404 });
          expect(await drafts(p)).toEqual([null]);
        }, 60_000);
      }
    }
  }
});

describe('[#42323] the REST door: DELETE /api/v1/meta/:type/:name?package=', () => {
  /** The real `RestServer`'s routes over the cell's real protocol, called as the HTTP adapter calls them. */
  function restDoor(p: Awaited<ReturnType<typeof boot>>) {
    const server = { get() {}, post() {}, put() {}, delete() {}, patch() {}, use() {}, async listen() {}, async close() {} };
    const rest = new RestServer(server as any, p.protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => CALLER.executionContext;
    rest.registerRoutes();
    return async (method: 'GET' | 'DELETE', type: string, query: Record<string, string>) => {
      const route = rest.getRoutes().find((r: any) => r.method === method && r.path === '/api/v1/meta/:type/:name')!;
      const res: any = { statusCode: 200, body: undefined };
      Object.assign(res, {
        status(c: number) { res.statusCode = c; return res; },
        json(b: unknown) { res.body = JSON.parse(JSON.stringify(b)); return res; },
        header() { return res; }, setHeader() {}, write() {}, end() {}, send() {},
      });
      await (route.handler as any)({ method, path: `/api/v1/meta/${type}/${X}`, params: { type, name: X }, query, body: {}, headers: {} }, res);
      return { status: res.statusCode as number, body: res.body };
    };
  }

  for (const type of SERVED_TYPES) {
    it(`${type} · environment kernel · shipped first · hr enabled: GET ?package=crm serves the environment's row, DELETE ?package=crm removes it, and GET then serves crm's`, async () => {
      const p = await environmentRowCell(type, 'shipped first', 'env_qa', 'enabled');
      const call = restDoor(p);
      const label = (b: any) => (b?.item ?? b?.data?.item ?? b)?.label;

      const before = await call('GET', type, { package: CRM });
      expect({ status: before.status, label: label(before.body) }).toEqual({ status: 200, label: ENV_LABEL });
      const deleted = await call('DELETE', type, { package: CRM });
      expect({ status: deleted.status, reset: deleted.body?.reset }, JSON.stringify(deleted.body)).toEqual({ status: 200, reset: true });
      expect(await p.rows()).toEqual([row(type, HR)]);
      const after = await call('GET', type, { package: CRM });
      expect({ status: after.status, label: label(after.body) }).toEqual({ status: 200, label: 'Shipped by crm' });
    }, 60_000);
  }
});

describe('[#42323] uninstalling the shipping package removes its own rows, never the environment\'s row beside them', () => {
  // An email template is one row per locale. The uninstall names no locale, so
  // for crm's `fr-FR` row it addresses the canonical one, which crm stores no
  // row of and the environment does.
  it('the environment\'s en-US email template stays though crm ships it and stores a row of another locale', async () => {
    process.env.OS_HOME = newDir();
    const p = await boot(newDir(), { protocolEnvironmentId: 'env_qa' });
    const pr = p.protocol as any;
    const template = (locale: string, label: string) => ({ ...overlayBodyOf('email_template', label), locale });
    await pr.installPackage({ manifest: { id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' } });
    p.engine.registry.registerItem('email_template' as any, template('en-US', 'Shipped by crm') as any, 'name' as any, CRM);
    const store = (member: string | null, packageId: string | null, body: Row) => (p.engine as any).insert('sys_metadata', {
      type: 'email_template', name: X, package_id: packageId, bundle_member: member, metadata: JSON.stringify(body), state: 'active', version: 1,
    }, { context: { isSystem: true } });
    await store(null, null, template('en-US', ENV_LABEL));
    await store('fr-FR', CRM, template('fr-FR', 'crm fr'));

    await pr.deletePackage({ packageId: CRM });

    expect(await p.metadataRows({ name: X })).toContain(`email_template/${X}@null`);
  }, 60_000);
});
