// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43341, ADR-0150 D3] A metadata delete that names no package never removes
 * a disabled package's item.
 *
 * Package `hr` holds its own stored item X and is disabled, so no read naming
 * no package shows X. Two arrangements of the store:
 *
 *  - BESIDE: a row of X bound to no package is stored too, before hr's row or
 *    after it;
 *  - ALONE: hr's row is the only one.
 *
 * ## FROM (measured on `main` 2fab9d55 and on this file's base c7a61a21)
 *
 * BESIDE, the delete naming no package answered `200` and removed hr's row:
 * for `dashboard`, `report`, `page`, `book`, `flow`, `app` and `hook` when the
 * other row was stored last, for every other type in both orders. ALONE, it
 * did so for the types the registry does not read by package (`view`,
 * `action`, `doc`, `position` and others). Enabling hr did not bring X back.
 *
 * ## TO (pinned here)
 *
 * `409 RESOURCE_CONFLICT` with nothing removed, for every type, in both
 * orders, on a kernel bound to an environment and on one that is not, in the
 * process that disabled hr and in one started after it. Enabled again, hr
 * serves its item. Beside an enabled package that ships X, hr's row counts as
 * not stored ([#43184]): the delete answers `200` and leaves it.
 *
 * ## The composition
 *
 * A REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the
 * REAL `PackageServicePlugin` and `ObjectStackProtocolImplementation`, and the
 * REAL `HttpDispatcher` for the install, disable and enable. The rows are laid
 * in the store and hydrated by the next boot, one row of every type at once,
 * so one boot judges every type. The HTTP doors, and the route by which a
 * running server reaches BESIDE, are pinned in
 * `meta-delete-disabled-stored-row-43341.http.pin.test.ts`.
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
// Paid during collection, not inside a case's clock: the state store loads it lazily.
import '@objectstack/metadata';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadDisabledPackageIds } from './package-state-store.js';

const HR = 'com.qa.hr';
const CRM = 'com.qa.crm';
const ENV = 'platform';
const X = 'qa_shared_x';
type Row = Record<string, any>;

/** The platform's own caller: the package doors ask further capabilities for some of the types laid here. */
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
  const dir = mkdtempSync(join(tmpdir(), 'os-43341-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// Which packages are disabled is kept under OS_HOME: one home per case.
beforeEach(() => { process.env.OS_HOME = newDir(); });

/** One process over the database in `dir`: sys_packages rehydrates, then the stored rows hydrate, as a server start does. */
async function boot(dir: string, environmentId: string | undefined, ship: (engine: ObjectQL) => void = () => {}) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
  engine.registry.setInitialDisabledPackageIds(loadDisabledPackageIds(ENV));
  ship(engine);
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
  await protocol.loadMetaFromDb();
  let destroyed = false;
  const destroy = async () => { if (!destroyed) { destroyed = true; await engine.destroy(); } };
  cleanup.push(destroy);
  const packages = async (method: string, path: string, body: unknown = {}) => {
    const { response } = await dispatcher.handlePackages(path, method, body, {}, CALLER);
    if (!response || response.status >= 300) throw new Error(`precondition: ${method} /packages${path}: ${JSON.stringify(response?.body)}`);
  };
  return {
    engine,
    protocol,
    destroy,
    install: (id: string, namespace: string, more: Row = {}) => packages('POST', '', { manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace, ...more } }),
    disable: (id: string) => packages('PATCH', `/${id}/disable`),
    enable: (id: string) => packages('PATCH', `/${id}/enable`),
    lay: async (type: string, packageId: string | null, extra: Row = {}) => {
      await (engine as any).insert('sys_metadata', {
        type, name: X, package_id: packageId, metadata: JSON.stringify(bodyOf(type, labelOf(packageId))), state: 'active', version: 1, ...extra,
      }, { context: { isSystem: true } });
    },
    /** The packages X's active rows are bound to, `null` for the row bound to none, sorted. */
    rows: async (type: string, state = 'active') => ((await engine.find('sys_metadata', { where: { type, name: X, state } })) as any[])
      .map((r) => (r.package_id ?? null) as string | null).sort(),
    read: (type: string, packageId?: string) => protocol.getMetaItem({ type, name: X, ...(packageId ? { packageId } : {}) }).then(
      (answer: any) => answer?.item?.label ?? null,
      (e: any) => ((e?.status >= 400 && e?.status < 500) ? null : Promise.reject(e)),
    ) as Promise<string | null>,
    /** A receipt's `reset`, or the refusal's envelope. */
    del: (type: string, more: Row = {}) => protocol.deleteMetaItem({ type, name: X, ...more }).then(
      (receipt: any) => receipt?.reset as boolean,
      (e: any) => ({ code: e?.code, status: e?.status, message: String(e?.message) }),
    ) as Promise<boolean | { code: string; status: number; message: string }>,
  };
}
type Process = Awaited<ReturnType<typeof boot>>;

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
const labelOf = (packageId: string | null) => (packageId === null ? 'env own' : `${packageId} own`);
const bodyOf = (type: string, label: string): Row => ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(BODY[type] ?? {}), name: X, label });

/**
 * Every type an administrator can write at runtime, derived from the type
 * registry, less two whose published row only their own Setup door removes
 * (refused `400` here, as before). The types left out are code-only
 * (`field` and others): no door stores a row of one.
 */
const TYPES: readonly string[] = (DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowRuntimeCreate?: boolean; allowEnvironmentOverlay?: boolean }>)
  .filter((entry) => entry.allowRuntimeCreate === true || entry.allowEnvironmentOverlay === true)
  .map((entry) => entry.type)
  .filter((type) => type !== 'position_extension' && type !== 'permission_extension' && type !== 'package');

/** `check(type)` for every type, keyed by type, so one failure names each type it holds for. */
async function forEveryType<T>(check: (type: string) => Promise<T>): Promise<Record<string, T>> {
  const out: Record<string, T> = {};
  for (const type of TYPES) out[type] = await check(type);
  return out;
}
const everyType = <T>(value: T) => Object.fromEntries(TYPES.map((type) => [type, value]));

type Arrangement = readonly (string | null)[];
const ARRANGEMENTS: ReadonlyArray<readonly [string, Arrangement]> = [
  ['BESIDE, hr\'s row stored last', [null, HR]],
  ['BESIDE, the row bound to no package stored last', [HR, null]],
  ['ALONE', [HR]],
];

/** hr installed, one row of every type per `arrangement`, hydrated by a restart, then hr disabled. */
async function disabledHolder(environmentId: string | undefined, arrangement: Arrangement, restart: boolean): Promise<Process> {
  const dir = newDir();
  const first = await boot(dir, environmentId);
  await first.install(HR, 'hr');
  for (const type of TYPES) for (const packageId of arrangement) await first.lay(type, packageId);
  await first.destroy();
  const p = await boot(dir, environmentId);
  await p.disable(HR);
  if (!restart) return p;
  await p.destroy();
  return boot(dir, environmentId);
}

const REFUSED = { code: 'RESOURCE_CONFLICT', status: 409 };
/** The refusal's envelope. It names no package (a disabled one is never named) and fits the 500 characters a door shows. */
function envelope(answer: unknown) {
  if (typeof answer !== 'object' || answer === null) return answer;
  const { code, status, message } = answer as { code: string; status: number; message: string };
  return message.includes(HR) || message.length > 500 ? { code, status, message } : { code, status };
}

describe('[#43341] a delete naming no package leaves a disabled package\'s item stored, for every type', () => {
  it('the derived types hold every type the card measured (a derivation that went empty would pin nothing)', () => {
    expect(TYPES).toEqual(expect.arrayContaining([
      'dataset', 'tool', 'skill', 'email_template', 'action', 'view', 'doc', 'position',
      'dashboard', 'report', 'page', 'book', 'flow', 'permission',
    ]));
  });

  for (const [arrangement, packages] of ARRANGEMENTS) {
    for (const [kernel, environmentId, restart] of [
      ['environment kernel', 'env_qa', false],
      ['environment kernel, started after the disable', 'env_qa', true],
      ['kernel with no environment, started after the disable', undefined, true],
    ] as const) {
      it(`${arrangement} · ${kernel}: 409, nothing removed, and hr serves its item once enabled`, async () => {
        const p = await disabledHolder(environmentId, packages, restart);

        expect(await forEveryType(async (type) => envelope(await p.del(type)))).toEqual(everyType(REFUSED));
        expect(await forEveryType((type) => p.rows(type))).toEqual(everyType([...packages].sort()));

        await p.enable(HR);
        expect(await forEveryType((type) => p.read(type, HR))).toEqual(everyType(labelOf(HR)));
      }, 60_000);
    }
  }
});

describe('[#43341] the customization pair of a disabled package', () => {
  it('view: its row is left stored too, beside an enabled package that ships the item', async () => {
    const PAIR = `${HR}.custom`;
    const p = await boot(newDir(), 'env_qa', (engine) => {
      for (const [id, namespace] of [[HR, 'hr'], [CRM, 'crm']] as const) {
        engine.registerApp({ id, name: namespace, version: '1.0.0', type: 'app', namespace } as any);
        engine.registry.registerItem('view' as any, bodyOf('view', labelOf(id)) as any, 'name' as any, id);
      }
    });
    await p.install(PAIR, 'hr_custom', { dependencies: { [HR]: '^1.0.0' } });
    await p.lay('view', PAIR, { metadata: JSON.stringify({ ...bodyOf('view', 'hr customized'), overrides: { package: HR, basedOn: '1.0.0' } }) });
    await p.protocol.loadMetaFromDb();
    // hr ships in code here, and the package doors switch no such package off.
    p.engine.registry.disablePackage(HR);
    expect(await p.read('view')).toBe(labelOf(CRM));
    // [#43184] As with that row not stored: nothing to delete.
    expect([await p.del('view'), await p.rows('view')]).toEqual([false, [PAIR]]);
  }, 60_000);
});

describe('[#43341] the refusal\'s two ways on', () => {
  it('BESIDE: the delete naming hr removes hr\'s row, and the next one naming no package the environment\'s', async () => {
    const p = await disabledHolder('env_qa', [HR, null], false);
    expect(await forEveryType(async (type) => [await p.del(type, { packageId: HR }), await p.rows(type)])).toEqual(everyType([true, [null]]));
    expect(await forEveryType(async (type) => [await p.del(type), await p.rows(type)])).toEqual(everyType([true, []]));
  }, 60_000);

  it('ALONE: the delete naming hr removes its row while hr stays disabled; once hr is enabled, so does the one naming no package', async () => {
    const named = await disabledHolder('env_qa', [HR], false);
    expect(await forEveryType(async (type) => [await named.del(type, { packageId: HR }), await named.rows(type)])).toEqual(everyType([true, []]));

    const enabled = await disabledHolder('env_qa', [HR], true);
    await enabled.enable(HR);
    expect(await forEveryType(async (type) => [await enabled.del(type), await enabled.rows(type)])).toEqual(everyType([true, []]));
  }, 60_000);
});

describe('[#43341] CONTROL: a delete naming no package whose target is no disabled package\'s row is served as before', () => {
  it('the environment\'s own row, of a name no package holds, beside a disabled package that holds other names', async () => {
    const dir = newDir();
    const p = await boot(dir, 'env_qa');
    await p.install(HR, 'hr');
    for (const type of TYPES) await p.lay(type, null);
    await p.protocol.loadMetaFromDb();
    await p.disable(HR);
    expect(await forEveryType(async (type) => [await p.del(type), await p.rows(type)])).toEqual(everyType([true, []]));
  }, 60_000);

  it('a row left under the id of a package that is not installed (nothing can enable it)', async () => {
    const dir = newDir();
    const p = await boot(dir, 'env_qa');
    for (const type of TYPES) await p.lay(type, 'com.qa.gone');
    await p.protocol.loadMetaFromDb();
    expect(await forEveryType(async (type) => [await p.del(type), await p.rows(type)])).toEqual(everyType([true, []]));
  }, 60_000);

  for (const type of ['view', 'dashboard']) {
    it(`${type}: the environment's row, beside a disabled package's, of an item an enabled package ships`, async () => {
      const dir = newDir();
      const ship = (engine: ObjectQL) => {
        engine.registerApp({ id: CRM, name: 'crm', type: 'app', namespace: 'crm' } as any);
        engine.registry.registerItem(type as any, bodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
      };
      const first = await boot(dir, 'env_qa', ship);
      await first.install(HR, 'hr');
      await first.lay(type, null);
      await first.lay(type, HR);
      await first.disable(HR);
      await first.destroy();
      const p = await boot(dir, 'env_qa', ship);
      expect([await p.del(type), await p.rows(type)]).toEqual([true, [HR]]);
      // …and with that row gone, hr's is not the next to go.
      expect([await p.rows(type), await p.read(type)]).toEqual([[HR], 'Shipped by crm']);
      expect([await p.del(type), await p.rows(type)]).toEqual([false, [HR]]);
    }, 60_000);
  }

  it('a draft discard still removes the draft bound to no package beside a disabled package\'s published row', async () => {
    const dir = newDir();
    const p = await boot(dir, 'env_qa');
    await p.install(HR, 'hr');
    await p.lay('view', HR);
    await p.lay('view', null, { state: 'draft' });
    await p.protocol.loadMetaFromDb();
    await p.disable(HR);
    expect([await p.del('view', { state: 'draft' }), await p.rows('view', 'draft'), await p.rows('view')]).toEqual([true, [], [HR]]);
  }, 60_000);
});
