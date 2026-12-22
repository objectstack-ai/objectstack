// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42531] A per-item publish naming no package, of a name another namespace's
 * package ships, where a package holds its OWN stored item of that name.
 *
 * Package `crm` (namespace `crm`) ships X in code. Package `hr` (namespace
 * `hr`) holds its own active row X and a draft of it, saved naming hr. The
 * read, the save, the delete and the draft discard of X naming no package
 * refuse there: two packages hold the name (`ownItemHoldersRefusal`, #42012,
 * #42324). The publish naming no package asks the same question.
 *
 * ## FROM (measured on `main` d6f762b1 over this file's compositions)
 *
 * The publish took its address from the stored rows alone, which know hr and
 * not the shipper: it answered success and promoted hr's draft over hr's own
 * row in every cell (dashboard, report and email_template; both kernels; both
 * registration orders), and the same for a `page`. With no draft of hr's, a
 * package-unbound draft was promoted over hr's row, also beside the
 * environment's own overlay of X. With crm's draft alone stored it answered
 * `404 NO_DRAFT`, naming hr as the package a bare publish promotes.
 *
 * ## TO (pinned here)
 *
 * In each of those the publish naming no package answers
 * `409 RESOURCE_CONFLICT` naming both packages, and every stored row stays.
 *
 * ## Answers as before (pinned here, green FROM and TO)
 *
 *  - no draft of X is stored at all: `404 NO_DRAFT`;
 *  - hr holds only a draft of X, no published X: the own-item judgment reads
 *    active rows, so the read serves crm's X, the draft read serves hr's draft,
 *    and the publish promotes it into hr;
 *  - the environment's own `action` draft, on an object neither package's
 *    action binds: the seal's `403 NOT_OVERRIDABLE`;
 *  - an item locked against writes: `403 ITEM_LOCKED`, answered before the
 *    holders.
 *
 * ## CONTROLs
 *
 *  - the publish naming hr, and hr's package publish, promote hr's draft;
 *  - a publish naming no package where hr alone holds the name (nothing ships
 *    it) promotes hr's draft;
 *  - beside no second holder, the draft of the environment's own overlay is
 *    promoted into the overlay.
 *
 * ## The composition
 *
 * The harness of `meta-save-packageless-own-item-42324.integration.test.ts`:
 * a REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk), the
 * REAL `PackageServicePlugin` and the REAL `ObjectStackProtocolImplementation`.
 * crm's X is registered in code (`registerItem` with crm's id). A
 * package-unbound row is laid straight into the store: a save naming no
 * package is refused in these compositions, so only an older build, or a save
 * from before hr held its item, stores one. The publishes call the protocol's
 * `publishMetaItem`, the verb `POST /api/v1/meta/:type/:name/publish`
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
  hashSpec,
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
  home = mkdtempSync(join(tmpdir(), 'os-42531-home-'));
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
  const dir = mkdtempSync(join(tmpdir(), 'os-42531-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Row = Record<string, any>;
type Order = 'shipped first' | 'shipped last';
type Kernel = 'environment kernel' | 'kernel with no environment';
const ORDERS: readonly Order[] = ['shipped first', 'shipped last'];
const KERNELS: ReadonlyArray<readonly [Kernel, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

/**
 * The package-scoped types that open an environment overlay
 * (`allowEnvironmentOverlay`), derived as the protocol derives them.
 */
const REGISTRY = DEFAULT_METADATA_TYPE_REGISTRY as ReadonlyArray<{ type: string; allowEnvironmentOverlay?: boolean }>;
const OVERLAY_TYPES: readonly string[] = REGISTRY
  .filter((entry) => entry.allowEnvironmentOverlay === true && (PACKAGE_SCOPED_TYPES as readonly string[]).includes(entry.type))
  .map((entry) => entry.type);

/** What a type's create seed lacks of a valid body. */
const EXTRA: Record<string, Row> = {
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
  page: { type: 'record', regions: [{ name: 'main', components: [{ type: 'record:details' }] }] },
};
const bodyOf = (type: string, label: string, extra: Row = {}): Row => ({
  ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(EXTRA[type] ?? {}), name: X, label, ...extra,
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

const hrActive = (type: string, extra: Row = {}): Held => ({ packageId: HR, state: 'active', body: bodyOf(type, 'hr own', extra) });
const hrDraft = (type: string, extra: Row = {}): Held => ({ packageId: HR, state: 'draft', body: bodyOf(type, 'hr draft', extra) });
const crmDraft = (type: string): Held => ({ packageId: CRM, state: 'draft', body: bodyOf(type, 'crm draft') });
const overlay = (type: string): Held => ({ packageId: null, state: 'active', body: bodyOf(type, 'environment overlay') });
const unboundDraft = (type: string, extra: Row = {}): Held => ({ packageId: null, state: 'draft', body: bodyOf(type, 'package-unbound draft', extra) });

/** `PACKAGE:STATE:LABEL` of every stored row of X. */
async function rowsOfX(p: Booted): Promise<string[]> {
  const rows = (await (p.engine as any).find('sys_metadata', { where: { name: X } })) as any[];
  return rows
    .map((r) => `${r.package_id ?? ''}:${r.state}:${(typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata)?.label}`)
    .sort();
}
const shown = (rows: readonly Held[]): string[] => rows.map((r) => `${r.packageId ?? ''}:${r.state}:${r.body.label}`).sort();

/** The publish's answer: success, or a refusal's `code`, `status` and `message`. */
type PublishAnswer = { success?: unknown; code?: unknown; status?: unknown; message?: string };
const publish = (p: Booted, request: Row): Promise<PublishAnswer> => (p.protocol as any).publishMetaItem({ name: X, ...request }).then(
  (ok: any) => ({ success: ok?.success }),
  (err: any) => ({ code: err?.code, status: err?.status, message: String(err?.message) }),
);

/** The refusal naming both holders: the envelope, and each package named in its message. */
function expectRefusedNamingBoth(answer: PublishAnswer) {
  expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
  expect(answer.message).toContain(CRM);
  expect(answer.message).toContain(HR);
}

describe('a per-item publish naming no package beside another package\'s own item (#42531)', () => {
  it('derives the overlay types this file pins', () => {
    expect([...OVERLAY_TYPES].sort()).toEqual(['dashboard', 'email_template', 'report']);
  });

  // `page` stands for the types sealed against overlays, which the same judgment counts.
  for (const type of [...OVERLAY_TYPES, 'page']) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`${type} · ${kernel} · ${order}: hr's draft is not promoted, refused naming both`, async () => {
      const rows = [hrActive(type), hrDraft(type)];
      const p = await composition(type, order, environmentId, rows);
      expectRefusedNamingBoth(await publish(p, { type }));
      expect(await rowsOfX(p)).toEqual(shown(rows));
    }, 60_000);
  }

  // `action` resolves its draft address on an arm of its own (the object the
  // draft binds): bound to the object hr's row binds, the draft is hr's.
  for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`action · ${kernel} · ${order}: hr's draft on the same object is not promoted, refused naming both`, async () => {
      const onA = { objectName: 'qa_obj_a' };
      const rows = [hrActive('action', onA), hrDraft('action', onA)];
      const p = await composition('action', order, environmentId, rows, onA);
      expectRefusedNamingBoth(await publish(p, { type: 'action' }));
      expect(await rowsOfX(p)).toEqual(shown(rows));
    }, 60_000);
  }

  const DASHBOARD = 'dashboard';
  const OTHER_ROWS: ReadonlyArray<readonly [string, readonly Held[]]> = [
    ['a package-unbound draft beside hr\'s row', [hrActive(DASHBOARD), unboundDraft(DASHBOARD)]],
    ['a package-unbound draft beside the environment\'s overlay and hr\'s row', [overlay(DASHBOARD), hrActive(DASHBOARD), unboundDraft(DASHBOARD)]],
    ['hr\'s draft beside the environment\'s overlay and hr\'s row', [overlay(DASHBOARD), hrActive(DASHBOARD), hrDraft(DASHBOARD)]],
    ['crm\'s draft beside hr\'s row', [hrActive(DASHBOARD), crmDraft(DASHBOARD)]],
  ];
  for (const [what, rows] of OTHER_ROWS) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
    it(`dashboard · ${kernel} · ${order} · ${what}: refused naming both, every row stays`, async () => {
      const p = await composition(DASHBOARD, order, environmentId, rows);
      expectRefusedNamingBoth(await publish(p, { type: DASHBOARD }));
      expect(await rowsOfX(p)).toEqual(shown(rows));
    }, 60_000);
  }

  describe('answers as before', () => {
    for (const [kernel, environmentId] of KERNELS) {
      it(`dashboard · ${kernel}: no draft stored, NO_DRAFT`, async () => {
        const rows = [hrActive(DASHBOARD)];
        const p = await composition(DASHBOARD, 'shipped first', environmentId, rows);
        const answer = await publish(p, { type: DASHBOARD });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'NO_DRAFT', status: 404 });
        expect(await rowsOfX(p)).toEqual(shown(rows));
      }, 60_000);

      it(`dashboard · ${kernel}: hr holds only a draft, promoted into hr`, async () => {
        const p = await composition(DASHBOARD, 'shipped first', environmentId, [hrDraft(DASHBOARD)]);
        const answer = await publish(p, { type: DASHBOARD });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr draft`]);
      }, 60_000);

      it(`action · ${kernel}: the environment's own draft on a third object keeps the seal's refusal`, async () => {
        const rows = [hrActive('action', { objectName: 'qa_obj_b' }), unboundDraft('action', { objectName: 'qa_obj_c' })];
        const p = await composition('action', 'shipped first', environmentId, rows, { objectName: 'qa_obj_a' });
        const answer = await publish(p, { type: 'action' });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(await rowsOfX(p)).toEqual(shown(rows));
      }, 60_000);

      it(`dashboard · ${kernel}: hr's locked item answers its lock first`, async () => {
        // The metadata API never sets a lock, so the locked row is laid.
        const rows: Held[] = [{ ...hrActive(DASHBOARD, { _lock: 'full' }), laid: true }, unboundDraft(DASHBOARD)];
        const p = await composition(DASHBOARD, 'shipped first', environmentId, rows);
        const answer = await publish(p, { type: DASHBOARD });
        expect({ code: answer.code, status: answer.status }, JSON.stringify(answer)).toEqual({ code: 'ITEM_LOCKED', status: 403 });
        expect(await rowsOfX(p)).toEqual(shown(rows));
      }, 60_000);
    }
  });

  describe('CONTROL', () => {
    for (const type of OVERLAY_TYPES) for (const [kernel, environmentId] of KERNELS) for (const order of ORDERS) {
      it(`${type} · ${kernel} · ${order}: the publish naming hr promotes hr's draft`, async () => {
        const p = await composition(type, order, environmentId, [hrActive(type), hrDraft(type)]);
        const answer = await publish(p, { type, packageId: HR });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr draft`]);
      }, 60_000);
    }

    for (const [kernel, environmentId] of KERNELS) {
      it(`dashboard · ${kernel}: hr's package publish promotes hr's draft`, async () => {
        const p = await composition(DASHBOARD, 'shipped first', environmentId, [hrActive(DASHBOARD), hrDraft(DASHBOARD)]);
        const answer = await (p.protocol as any).publishPackageDrafts({ packageId: HR });
        expect(answer?.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr draft`]);
      }, 60_000);

      it(`dashboard · ${kernel}: hr alone holds the name, the publish naming no package promotes hr's draft`, async () => {
        const p = await composition(DASHBOARD, 'shipped by nobody', environmentId, [hrActive(DASHBOARD), hrDraft(DASHBOARD)]);
        const answer = await publish(p, { type: DASHBOARD });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([`${HR}:active:hr draft`]);
      }, 60_000);

      it(`dashboard · ${kernel}: the environment's overlay with no second holder, its draft is promoted`, async () => {
        const p = await composition(DASHBOARD, 'shipped first', environmentId, [overlay(DASHBOARD), unboundDraft(DASHBOARD)]);
        const answer = await publish(p, { type: DASHBOARD });
        expect(answer.success, JSON.stringify(answer)).toBe(true);
        expect(await rowsOfX(p)).toEqual([':active:package-unbound draft']);
      }, 60_000);
    }
  });
});
