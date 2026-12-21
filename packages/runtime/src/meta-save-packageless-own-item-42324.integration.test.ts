// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42324] A metadata save naming no package, of a `dashboard`, `report` or
 * `email_template` name another namespace's package ships, where a package
 * holds its OWN stored item of that name.
 *
 * Package `crm` (namespace `crm`) ships X in code. Package `hr` (namespace
 * `hr`) holds its own stored row X. The read and the delete of X naming no
 * package answer `409 RESOURCE_CONFLICT` naming both (`ownItemHoldersRefusal`,
 * #42012). The save naming no package asks the same question.
 *
 * ## FROM (measured on `main` d00f5a22 plus PR #42313 head 21484252)
 *
 * The save asked the registry alone, which counts hr's row only where it was
 * laid before crm's X registered, and otherwise took the row's package as its
 * address: the save answered success and rewrote hr's own row in 5 of the 8
 * cells (both kernels × both registration orders × hr's row saved through the
 * door or laid by the store and hydrated), and the draft save wrote its draft
 * at hr in the same 5. Beside the environment's own package-unbound overlay
 * of X, the save rewrote hr's row, not the overlay, in all 4 cells.
 *
 * ## TO (pinned here)
 *
 * The publish save and the draft save naming no package answer
 * `409 RESOURCE_CONFLICT` naming both packages in every cell, and nothing is
 * written: hr's row keeps its body, no draft is stored, and beside the
 * overlay both rows stay as they were.
 *
 * ## CONTROLs
 *
 *  - the save naming hr rewrites hr's row in every cell;
 *  - a save naming no package where hr alone holds the name (nothing ships
 *    it) rewrites hr's row, as before;
 *  - beside the environment's overlay with no second holder, the save naming
 *    no package edits the overlay, as before.
 *
 * ## The composition
 *
 * The harness of `meta-delete-packageless-own-item-41357.integration.test.ts`:
 * a REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the
 * REAL `PackageServicePlugin` and the REAL `ObjectStackProtocolImplementation`.
 * crm's X is registered in code (`registerItem` with crm's id). The saves call
 * the protocol's `saveMetaItem`, the verb `PUT /api/v1/meta/:type/:name`
 * delegates to.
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
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';
import { loadDisabledPackageIds } from './package-state-store.js';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { PACKAGE_SCOPED_TYPES } from '@objectstack/metadata-core';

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
  home = mkdtempSync(join(tmpdir(), 'os-42324-home-'));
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
    destroy,
    /** `TYPE/NAME@PACKAGE` of every stored row of `where`. */
    async metadataRows(where: Record<string, string>) {
      const rows = (await engine.find('sys_metadata', { where })) as any[];
      return rows.map((r) => `${r.type}/${r.name}@${r.package_id}`).sort();
    },
  };
}

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-42324-db-'));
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

/** A spec-valid body per type, over the type's create seed. */
const bodyOf = (type: string, name: string, label: string): Row => ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), name, label });

/** The save's answer: success, or a refusal's `code`, `status` and `message`. */
type SaveAnswer = { success?: unknown; code?: unknown; status?: unknown; message?: string };

/** The refusal naming both holders: the envelope, and each package named in its message. */
function expectRefusedNamingBoth(answer: SaveAnswer) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.message).toContain(CRM);
  expect(answer.message).toContain(HR);
}

/**
 * The package-scoped types that open an environment overlay
 * (`allowEnvironmentOverlay`), derived as the protocol derives them.
 */
const REGISTRY = DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean }>;
const OVERLAY_TYPES: readonly string[] = REGISTRY
  .filter((entry) => entry.allowEnvironmentOverlay === true && (PACKAGE_SCOPED_TYPES as readonly string[]).includes(entry.type))
  .map((entry) => entry.type);
const OVERLAY_BODY: Record<string, Row> = {
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
};
const overlayBodyOf = (type: string, label: string): Row => ({ ...bodyOf(type, X, label), ...(OVERLAY_BODY[type] ?? {}) });

/**
 * crm and hr installed through the protocol; crm's X registered in code
 * before hr installs (`shipped first`), after hr holds its row (`shipped
 * last`), or not at all (`shipped by nobody`); hr's row X arrives per `setup`.
 */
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

const settleSave = (run: Promise<unknown>): Promise<SaveAnswer> => run.then(
  (ok: any) => ({ success: ok?.success }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** `PACKAGE:STATE:LABEL` of every stored row of X. */
async function rowsOfX(p: { engine: any }): Promise<string[]> {
  const rows = (await p.engine.find('sys_metadata', { where: { name: X } })) as any[];
  return rows
    .map((r) => `${r.package_id ?? ''}:${r.state}:${(typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata)?.label}`)
    .sort();
}

const MODES = ['publish', 'draft'] as const;

describe('a save naming no package beside another package\'s own dashboard, report or email_template (#42324)', () => {
  it('derives the overlay types this file pins', () => {
    expect([...OVERLAY_TYPES].sort()).toEqual(['dashboard', 'email_template', 'report']);
  });

  for (const type of OVERLAY_TYPES) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) for (const setup of SETUPS) for (const mode of MODES) {
    it(`${type} · ${kernel} · ${order} · ${setup} · ${mode}: refused naming both, nothing written`, async () => {
      const p = await overlayComposition(type, order, setup, environmentId);
      const answer = await settleSave((p.protocol as any).saveMetaItem({ type, name: X, mode, item: overlayBodyOf(type, 'bare save') }));
      expectRefusedNamingBoth(answer);
      expect(await rowsOfX(p)).toEqual([`${HR}:active:hr own`]);
    }, 60_000);
  }

  for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`beside the environment's own overlay · ${kernel} · ${order}: refused naming both, both rows stay`, async () => {
      const type = 'dashboard';
      const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
      const ship = () => p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
      const install = (id: string, namespace: string) => p.protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
      await install(CRM, 'crm');
      ship();
      await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'environment overlay') });
      await install(HR, 'hr');
      await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'hr own'), packageId: HR });
      if (order === 'shipped last') ship();
      const answer = await settleSave((p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'bare save') }));
      expectRefusedNamingBoth(answer);
      expect(await rowsOfX(p)).toEqual([`:active:environment overlay`, `${HR}:active:hr own`]);
    }, 60_000);
  }

  describe('CONTROL', () => {
    for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) for (const setup of SETUPS) {
      it(`dashboard · ${kernel} · ${order} · ${setup}: the save naming hr rewrites hr's row`, async () => {
        const type = 'dashboard';
        const p = await overlayComposition(type, order, setup, environmentId);
        const answer = await settleSave((p.protocol as any).saveMetaItem({ type, name: X, packageId: HR, item: overlayBodyOf(type, 'named save') }));
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:named save`]);
      }, 60_000);
    }

    for (const [kernel, environmentId] of KERNELS) {
      it(`dashboard · ${kernel}: hr alone holds the name, the save naming no package rewrites hr's row`, async () => {
        const type = 'dashboard';
        const p = await overlayComposition(type, 'shipped by nobody', 'saved through the door', environmentId);
        const answer = await settleSave((p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'bare save') }));
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:bare save`]);
      }, 60_000);

      it(`dashboard · ${kernel}: the environment's overlay with no second holder, the save naming no package edits it`, async () => {
        const type = 'dashboard';
        const p = await boot(newDir(), { protocolEnvironmentId: environmentId });
        await p.protocol.installPackage({ manifest: { id: CRM, name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' } } as any);
        p.engine.registry.registerItem(type as any, overlayBodyOf(type, 'Shipped by crm') as any, 'name' as any, CRM);
        await (p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'environment overlay') });
        const answer = await settleSave((p.protocol as any).saveMetaItem({ type, name: X, item: overlayBodyOf(type, 'bare save') }));
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([':active:bare save']);
      }, 60_000);
    }
  });
});
