// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44414, ADR-0150 D5/D9] Which metadata write says that a flow's bare
 * address ended (`flow-bare-address-ended`), over the real registry.
 *
 * Two packages of two namespaces may each hold a flow of one name; the bare
 * name is then refused, and each flow answers at its namespace address. Before
 * this, the write that brought the second flow answered as if nothing had
 * changed. Each case asks the write's answer AND the registry's bare read, so
 * a line and the refusal it describes are seen to agree.
 *
 * The composition is a REAL `ObjectKernel` with the REAL `ObjectQLPlugin`, a
 * REAL `SqlDriver` (better-sqlite3, on disk), the REAL `PackageServicePlugin`
 * and the REAL `ObjectStackProtocolImplementation`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';

type Row = Record<string, any>;

/** The package that ships the flow from code. */
const CRM = 'com.qa.crm';
/** A writable package of its own namespace. */
const OTHER = 'com.qa.other';
const NAME = 'take_order';
const RULE = 'flow-bare-address-ended';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const priorHome = process.env.OS_HOME;
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-44414-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  if (priorHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = priorHome;
  rmSync(home, { recursive: true, force: true });
});

let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warnSpy.mockRestore(); });

const flow = (label: string, name = NAME, more: Row = {}): Row => ({
  name, label, type: 'autolaunched', status: 'active', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [], ...more,
});
/** A flow posts from outside start. */
const inbound = (label: string): Row => flow(label, NAME, {
  type: 'api', nodes: [{ id: 'start', type: 'start', label: 'Start', config: { secretRef: 'orders_hook' } }],
});

/** One process: crm registered from code with `shipped`, and the writable package `OTHER` installed beside it. */
async function boot(shipped: Row[]) {
  const dir = mkdtempSync(join(tmpdir(), 'os-44414-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as any);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  await driver.initObjects([SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[]);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'com.qa.composition',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      ctx.getService<ObjectQL>('objectql').registerDriver(driver as never, true);
      await ctx.getService<{ register(manifest: unknown): Promise<void> | void }>('manifest')
        .register({ id: CRM, name: 'CRM', version: '1.0.0', type: 'app', namespace: 'crm', flows: shipped });
    },
  });
  await kernel.bootstrap();
  cleanup.push(() => kernel.shutdown());

  const engine = kernel.getService<ObjectQL>('objectql');
  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const packages = new PackageServicePlugin();
  await packages.init(ctx);
  await packages.start(ctx);
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => services as any, undefined, 'package-author') as any;
  services.set('protocol', protocol);
  await protocol.loadMetaFromDb();
  await protocol.installPackage({ manifest: { id: OTHER, name: 'Other', version: '1.0.0', type: 'app', namespace: 'other' } });
  return { engine, protocol };
}
type Booted = Awaited<ReturnType<typeof boot>>;

const save = (p: Booted, item: Row, packageId: string | undefined, more: Row = {}) =>
  p.protocol.saveMetaItem({ type: 'flow', name: item.name, item, ...(packageId ? { packageId } : {}), ...more });
/** What `answer` says of an ended address. */
const ended = (answer: any): any[] => (answer?.advisories ?? []).filter((a: any) => a.rule === RULE);
/** The bare read a caller with no package gets: the flow's label, `none`, or the refusal's status. */
const bare = (p: Booted, name = NAME): string => {
  try {
    return p.engine.registry.resolveItem<Row>('flow', name)?.label ?? 'none';
  } catch (e: any) {
    return String(e.status);
  }
};

describe('the write that brings the second flow of a name says that the bare address ended', () => {
  it('a save that is live at once', async () => {
    const p = await boot([inbound('Crm order')]);
    expect(bare(p)).toBe('Crm order');
    const saved = await save(p, flow('Other order'), OTHER, { userTextLocales: ['zh-CN'] });
    expect(saved.success).toBe(true);
    expect(bare(p)).toBe('409');
    expect(ended(saved)).toHaveLength(1);
    expect(ended(saved)[0]).toMatchObject({ severity: 'warning', where: `flow "${NAME}"` });
    expect(ended(saved)[0].message).toContain('takes calls from outside');
    expect(ended(saved)[0].hint).toContain(`${CRM}: /api/v1/automation/hooks/crm/${NAME}/HOOK_ID`);
    expect(ended(saved)[0].hint).toContain(`${OTHER}: /api/v1/automation/other/${NAME}/trigger`);
    expect(ended(saved)[0].userMessage).toContain('流程“Crm order”的短地址已失效');
    // The pair is there now: the next save of either says nothing.
    expect(ended(await save(p, flow('Other order 2'), OTHER))).toEqual([]);
  });

  it('a publish of one draft, and not the save of the draft', async () => {
    const p = await boot([flow('Crm order')]);
    expect(ended(await save(p, flow('Other order'), OTHER, { mode: 'draft' }))).toEqual([]);
    expect(bare(p)).toBe('Crm order');
    const published = await p.protocol.publishMetaItem({ type: 'flow', name: NAME, packageId: OTHER });
    expect(bare(p)).toBe('409');
    expect(ended(published)).toHaveLength(1);
    expect(ended(published)[0].message).toContain('No call from outside starts the flow');
  });

  it('a publish of a package\'s drafts, on the element of that flow alone', async () => {
    const p = await boot([flow('Crm order')]);
    await save(p, flow('Other order'), OTHER, { mode: 'draft' });
    await save(p, flow('Other refund', 'take_refund'), OTHER, { mode: 'draft' });
    const answer = await p.protocol.publishPackageDrafts({ packageId: OTHER });
    expect(bare(p)).toBe('409');
    expect(Object.fromEntries(answer.published.map((e: any) => [e.name, ended(e).length]))).toEqual({ [NAME]: 1, take_refund: 0 });
  });

  it('a restore of a deleted flow: one version, and the revert of a publish', async () => {
    const p = await boot([flow('Crm order')]);
    await save(p, flow('Other order'), OTHER, { mode: 'draft' });
    await p.protocol.publishPackageDrafts({ packageId: OTHER });
    await save(p, flow('Other order 2'), OTHER, { mode: 'draft' });
    const second = await p.protocol.publishPackageDrafts({ packageId: OTHER });
    const remove = () => p.protocol.deleteMetaItem({ type: 'flow', name: NAME, packageId: OTHER });
    await remove();
    expect(bare(p)).toBe('Crm order');
    const restored = await p.protocol.rollbackMetaItem({ type: 'flow', name: NAME, toVersion: 1, packageId: OTHER });
    expect(bare(p)).toBe('409');
    expect(ended(restored)).toHaveLength(1);
    await remove();
    const reverted = await p.protocol.revertCommit({ commitId: second.commitId, laterEdits: 'replace' });
    expect(reverted).toMatchObject({ failedCount: 0, revertedCount: 1 });
    expect(bare(p)).toBe('409');
    expect(ended(reverted)).toHaveLength(1);
  });
});

describe('a write that leaves the bare address as it was says nothing', () => {
  it('one holder', async () => {
    const p = await boot([]);
    expect(ended(await save(p, flow('Other order'), OTHER))).toEqual([]);
    expect(bare(p)).toBe('Other order');
  });

  it('the environment\'s own change beside a package\'s flow: it is served at the bare address', async () => {
    const p = await boot([flow('Crm order')]);
    expect(ended(await save(p, flow('Ours'), undefined).catch((e: any) => e))).toEqual([]);
    expect(bare(p)).not.toBe('409');
  });

  it('a holder that is disabled, before or beside the write', async () => {
    const p = await boot([flow('Crm order')]);
    p.engine.registry.disablePackage(CRM);
    expect(bare(p)).toBe('none');
    expect(ended(await save(p, flow('Other order'), OTHER))).toEqual([]);
    expect(bare(p)).toBe('Other order');
  });
});
