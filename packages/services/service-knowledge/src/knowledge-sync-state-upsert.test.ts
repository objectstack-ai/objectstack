// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A build's start written onto the sync-state row a source already has
 * (`ObjectStoreKnowledgeSyncState.startBuild`, `knowledge-sync-state.ts`), on a
 * REAL engine: `ObjectQLPlugin` over `SqlDriver` (better-sqlite3 on a file),
 * the platform's `QueueServicePlugin` and `KnowledgeServicePlugin`. No count
 * and no logger of the engine is mocked: what the engine answers a write, and
 * what it logs, are the facts pinned.
 *
 * What is pinned:
 *
 * - a build start onto the existing row is one update and no insert; onto no
 *   row, one insert; the guarded writes after it (progress, end, interrupted
 *   close, failure count) answer whether they landed;
 * - a boot that builds its source over an existing row, and an operator
 *   rebuild after it, record their builds and log nothing at warn or error,
 *   neither from the knowledge service nor from the engine.
 *
 * The defect these replace: the start was written with the row's id as the
 * whole `where`, which the engine runs as a by-id update answering the record,
 * not a count. The record read as "no row changed", the fallback insert hit
 * the primary key (the engine's `Insert operation failed` warning), and the
 * boot logged `[knowledge] the start of the build of source … was not
 * recorded` at error although the row was written.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QueueServicePlugin } from '@objectstack/service-queue';
import type { AdapterIndexStatus, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import { KnowledgeServicePlugin, type KnowledgeServicePluginOptions } from './knowledge-service-plugin.js';
import type { KnowledgeService } from './knowledge-service.js';
import { KNOWLEDGE_RECORD_SYNC_QUEUE } from './knowledge-record-sync-queue.js';
import { KNOWLEDGE_SYNC_STATE_OBJECT, ObjectStoreKnowledgeSyncState } from './knowledge-sync-state.js';
import { knowledgeIndexStatusActionHandler, knowledgeRebuildActionHandler, type KnowledgeIndexStatusEntry } from './knowledge-build-actions.js';

type Row = Record<string, unknown>;

const SYSTEM = { isSystem: true, positions: [], permissions: [], systemPermissions: [] } as never;
const HOST = 'test.knowledge-sync-state-upsert-host';

const KB_ARTICLE = {
  name: 'kb_article',
  label: 'KB article',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title' },
    body: { name: 'body', type: 'textarea', label: 'Body' },
    status: { name: 'status', type: 'text', label: 'Status' },
  },
};

const SOURCE = {
  name: 'kb',
  label: 'kb',
  adapter: 'memory',
  source: { kind: 'object', object: 'kb_article', content: ['title', 'body'], where: { status: 'published' } },
} as KnowledgeSource;

/** A store every node of a test shares: documents and the generation `completeBuild` recorded. */
function makeAdapter(): IKnowledgeAdapter {
  const docs = new Map<string, KnowledgeDocument>();
  const held: { fingerprint?: string; recipeHash?: string } = {};
  return {
    id: 'memory',
    embedding: { model: 'model-a', dimensions: 3 },
    async upsert(batch) { for (const doc of batch) docs.set(doc.id, doc); },
    async delete(ids) { for (const id of ids) docs.delete(id); },
    async search() { return []; },
    async listDocuments(_ctx, page) {
      const all = [...docs.values()].map((d) => ({ documentId: d.id, ...(d.docHash ? { docHash: d.docHash } : {}) }));
      const start = page.cursor === undefined ? 0 : Number(page.cursor);
      return { documents: all.slice(start, start + page.limit), ...(start + page.limit < all.length ? { nextCursor: String(start + page.limit) } : {}) };
    },
    async indexStatus(): Promise<AdapterIndexStatus> { return { ...held }; },
    async beginBuild(ctx) {
      if (held.fingerprint !== ctx.index!.fingerprint) {
        docs.clear();
        held.fingerprint = ctx.index!.fingerprint;
        delete held.recipeHash;
      }
    },
    async completeBuild(ctx) {
      held.fingerprint = ctx.index!.fingerprint;
      held.recipeHash = ctx.index!.recipeHash;
    },
  };
}

function hostPlugin(file: string, adapter: IKnowledgeAdapter): Plugin {
  return {
    name: HOST,
    version: '1.0.0',
    type: 'standard',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
      await driver.connect();
      ctx.registerService('driver.default', driver);
      ctx.getService<ObjectQL>('objectql').registry.registerObject(KB_ARTICLE as never, HOST);
    },
    async start(ctx: PluginContext) {
      ctx.getService<KnowledgeService>('knowledge').registerAdapter('memory', adapter);
    },
  } as unknown as Plugin;
}

/** A `single` install's Default Organization, seeded through the driver (the NOT NULL tenant column of `kb_article`). */
async function installDefaultOrganization(ql: ObjectQL): Promise<void> {
  if (!ql.getSchema('sys_organization')) {
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } } as never,
      HOST,
    );
  }
  await ql.syncSchemas();
  const driver = ql.getDriverForObject('sys_organization') as unknown as {
    create(o: string, d: Row): Promise<unknown>;
    findOne(o: string, q: unknown): Promise<unknown>;
  };
  if (await driver.findOne('sys_organization', { where: { id: 'org_default' } })) return;
  await driver.create('sys_organization', { id: 'org_default', name: 'Default' });
}

const kernels: ObjectKernel[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const k of kernels.splice(0)) {
    try { await k.shutdown(); } catch { /* noop */ }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function freshFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-knowledge-sync-state-upsert-'));
  dirs.push(dir);
  return join(dir, 'data.db');
}

/** One node over the file; the knowledge service logs to `logger`, a spy. */
async function bootNode(file: string, adapter: IKnowledgeAdapter, knowledge: KnowledgeServicePluginOptions = {}) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child() { return logger; } };
  const kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false } as never);
  kernels.push(kernel);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(hostPlugin(file, adapter));
  await kernel.use(new QueueServicePlugin({ adapter: 'db', db: { pollIntervalMs: 10, maxIdleIntervalMs: 20 } }));
  const plugin = new KnowledgeServicePlugin({ sources: [SOURCE], buildAtBoot: false, reconcile: false, ...knowledge });
  // The plugin logs through its context's logger: hand it the spy.
  const lifecycle = plugin as unknown as { init(ctx: PluginContext): Promise<void>; start(ctx: PluginContext): Promise<void> };
  const init = lifecycle.init.bind(plugin);
  const start = lifecycle.start.bind(plugin);
  const withLogger = (ctx: PluginContext): PluginContext =>
    new Proxy(ctx, { get: (target, key) => (key === 'logger' ? logger : Reflect.get(target, key)) });
  lifecycle.init = (ctx) => init(withLogger(ctx));
  lifecycle.start = (ctx) => start(withLogger(ctx));
  await kernel.use(plugin);
  await kernel.bootstrap();

  const ql = kernel.getService<ObjectQL>('objectql');
  await installDefaultOrganization(ql);
  const service = kernel.getService<KnowledgeService>('knowledge');
  const call = (handler: ReturnType<typeof knowledgeIndexStatusActionHandler>) =>
    handler({ namespace: 'knowledge', actionId: 'x', values: {}, payload: { source: 'kb' }, ctx: {} } as never);
  const status = async (): Promise<KnowledgeIndexStatusEntry> => {
    const answer = await call(knowledgeIndexStatusActionHandler(service));
    expect(answer.ok, answer.message).toBe(true);
    return (answer.details as { sources: KnowledgeIndexStatusEntry[] }).sources[0]!;
  };
  const rebuild = () => call(knowledgeRebuildActionHandler(service));
  const stateRows = async (): Promise<Row[]> => (await ql.find(KNOWLEDGE_SYNC_STATE_OBJECT, { context: SYSTEM } as never)) as Row[];
  return { kernel, ql, logger, status, rebuild, stateRows };
}

/** ObjectQL's own logger, where a refused insert is reported at warn. */
function engineLog(ql: ObjectQL) {
  const logger = (ql as unknown as { logger: { warn(...args: unknown[]): void; error(...args: unknown[]): void } }).logger;
  return { warn: vi.spyOn(logger, 'warn'), error: vi.spyOn(logger, 'error') };
}

/** The calls a spied engine method received for the sync-state object. */
const onState = (spy: { mock: { calls: unknown[][] } }): unknown[][] =>
  spy.mock.calls.filter((call) => call[0] === KNOWLEDGE_SYNC_STATE_OBJECT);

describe('a build start onto the row a source already has: one update, nothing logged at warn or error', () => {
  it('onto the existing row it updates once and inserts nothing; onto no row it inserts one; the guarded writes after it answer whether they landed', async () => {
    const n = await bootNode(freshFile(), makeAdapter());
    expect(await n.stateRows()).toHaveLength(1);
    const log = engineLog(n.ql);
    const insert = vi.spyOn(n.ql, 'insert');
    const update = vi.spyOn(n.ql, 'update');
    const state = new ObjectStoreKnowledgeSyncState(n.ql);
    const kb = { key: 'kb', source: 'kb', adapter: 'memory', object: 'kb_article' };
    const startedAt = new Date().toISOString();

    await state.startBuild(kb, 'kbuild_one', 'operator', startedAt);
    expect(onState(update)).toHaveLength(1);
    expect(onState(insert)).toHaveLength(0);
    expect(await state.read('kb')).toMatchObject({ buildId: 'kbuild_one', build: { status: 'running', trigger: 'operator', startedAt } });

    // No row yet: the start inserts it, once.
    insert.mockClear();
    await state.startBuild({ key: 'notes', source: 'notes' }, 'kbuild_two', 'reload', startedAt);
    expect(onState(insert)).toHaveLength(1);
    expect(await state.read('notes')).toMatchObject({ buildId: 'kbuild_two', build: { status: 'running', trigger: 'reload' }, failures: { count: 0 } });
    expect(await n.stateRows()).toHaveLength(2);

    // The guarded writes (a `where` holding more than the id) answer a count.
    const counts = { pages: 1, discovered: 3, indexed: 3, skipped: 0, purged: null, failed: 0 };
    const at = new Date().toISOString();
    expect(await state.progressBuild('kb', 'kbuild_one', counts)).toBe(true);
    expect(await state.progressBuild('kb', 'kbuild_stale', counts)).toBe(false);
    expect(await state.finishBuild('kb', 'kbuild_one', { status: 'done', finishedAt: at, counts, message: 'done' })).toBe(true);
    expect(await state.closeInterrupted('kb', 'kbuild_one', at)).toBe(false);
    expect(await state.closeInterrupted('notes', 'kbuild_two', at)).toBe(true);
    expect(await state.addFailure(kb, at, 'a sentence')).toEqual({ count: 1, first: true });
    const stored = (await state.read('kb'))!.failureCountStored;
    expect(await state.setFailures('kb', 5, { count: 0 })).toBe(false);
    expect(await state.setFailures('kb', stored, { count: 0 })).toBe(true);

    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('a boot that builds the source over its existing row, and an operator rebuild after it, record their builds and log nothing at warn or error', async () => {
    const file = freshFile();
    const adapter = makeAdapter();
    const seed = await bootNode(file, adapter);
    for (const title of ['Leave policy', 'Travel policy']) {
      await seed.ql.insert('kb_article', { title, body: `${title} body`, status: 'published' }, { context: SYSTEM } as never);
    }
    await vi.waitFor(async () => {
      const open = ((await seed.ql.find('sys_job_queue', { where: { queue: KNOWLEDGE_RECORD_SYNC_QUEUE }, context: SYSTEM } as never)) as Row[])
        .filter((r) => r.status === 'pending' || r.status === 'running');
      if (open.length > 0) throw new Error(`${open.length} record-sync message(s) still open`);
    }, { timeout: 5000, interval: 10 });
    kernels.splice(kernels.indexOf(seed.kernel), 1);
    await seed.kernel.shutdown();

    const n = await bootNode(file, adapter, { buildAtBoot: true });
    await vi.waitFor(async () => expect((await n.status()).build).toMatchObject({ trigger: 'boot', status: 'done' }), { timeout: 5000, interval: 20 });
    const log = engineLog(n.ql);

    expect(await n.rebuild()).toMatchObject({ ok: true, details: { build: { trigger: 'operator' } } });
    await vi.waitFor(async () => expect((await n.status()).build).toMatchObject({ trigger: 'operator', status: 'done' }), { timeout: 5000, interval: 20 });

    expect(n.logger.error).not.toHaveBeenCalled();
    expect(n.logger.warn).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
    expect(await n.stateRows()).toHaveLength(1);
  });
});
