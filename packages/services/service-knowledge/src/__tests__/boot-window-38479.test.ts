// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38479, ADR-0161 K8, the dated note on item 12] A service the runtime
 * composed is read as enabled or held once, at `kernel:bootstrapped`. A record
 * write can land before that reading: a seed, or a package's sample data, on
 * a new project's first boot. Its sync — inline, on the queue's per-message
 * path or on its batch path — calls no store until the reading:
 *
 * - held (no embedder, or the deployment's store not mounted): each completes
 *   without a sync, and no store is ever called for it;
 * - enabled: each runs once the reading is taken, as it would have before.
 *
 * The inline sync never holds the write up: a write the boot itself awaits
 * would otherwise wait for a reading that comes after it. A service a host
 * mounts itself has no such window and syncs at once, as it always did.
 *
 * The second half pins the reap guard on an enabled runtime-composed service:
 * it is registered at the reading, before the earliest sweep a host can run
 * at `kernel:bootstrapped`, so that sweep de-indexes before it deletes.
 */

import { describe, it, expect, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import { KnowledgeService } from '../knowledge-service.js';
import { KnowledgeServicePlugin } from '../knowledge-service-plugin.js';

/** The lifecycle service's guard shape, as `knowledge-reap-guard.ts` builds it. */
type ReapGuard = (object: string, rows: Array<Record<string, unknown>>) => Promise<Array<string | number>>;

const SOURCE: KnowledgeSource = {
  name: 'kb',
  label: 'KB',
  adapter: 'vec',
  source: { kind: 'object', object: 'kb_article', content: ['body'] },
};

function setup(opts: { runtimeComposed: boolean }) {
  const calls: string[] = [];
  const adapter: IKnowledgeAdapter = {
    id: 'vec',
    upsert: vi.fn(async () => { calls.push('upsert'); }),
    delete: vi.fn(async () => { calls.push('delete'); }),
    search: vi.fn(async () => { calls.push('search'); return []; }),
  };
  const rows: Record<string, unknown>[] = [{ id: 'r1', body: 'Seeded article' }];
  const engine = {
    find: vi.fn(async (_object: string, q: { where?: Record<string, unknown> } = {}) => {
      const ids = (q.where as { id?: { $in?: unknown[] } } | undefined)?.id?.$in;
      const wanted = (q.where as { id?: unknown } | undefined)?.id;
      return rows.filter((r) => (ids ? ids.includes(r.id) : typeof wanted === 'string' ? r.id === wanted : true));
    }),
    findOne: vi.fn(async () => rows[0]),
  } as unknown as IDataEngine;
  const warn = vi.fn();
  const service = new KnowledgeService({
    dataEngine: engine,
    logger: { warn, debug: () => undefined, info: () => undefined },
    ...(opts.runtimeComposed ? { enabledByConfiguration: true } : {}),
  });
  service.registerAdapter('vec', adapter);
  service.registerSource(SOURCE);
  return { service, adapter, calls, warn };
}

const MESSAGE = { source: 'kb', object: 'kb_article', recordId: 'r1', reason: 'event' };

/** Let every queued promise settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('[#38479] a record write before the boot reads a runtime-composed service calls no store', () => {
  it('held: the inline sync, a queued message and a queued batch wait, then complete without a sync; no store is called', async () => {
    const { service, calls, warn } = setup({ runtimeComposed: true });

    // Inline: the write is not held up.
    await expect(service.handleRecordUpsert('kb_article', { id: 'r1', body: 'Seeded article' })).resolves.toBeUndefined();
    await expect(service.handleRecordDelete('kb_article', 'r0')).resolves.toBeUndefined();
    // The queue's worker took the messages before the reading.
    const one = service.processRecordSync(MESSAGE);
    const batch = service.processRecordSyncBatch([{ data: MESSAGE }]);
    await settle();
    expect(calls).toEqual([]);

    service.settleEnablement({ embedder: 'no embedder provider is saved' });

    await expect(one).resolves.toBe('not-synced');
    await expect(batch).resolves.toEqual([{ ok: true, outcome: 'not-synced' }]);
    await settle();
    expect(calls).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('enabled: the same syncs wait for the reading, then run as ever', async () => {
    const { service, adapter, calls } = setup({ runtimeComposed: true });

    await service.handleRecordUpsert('kb_article', { id: 'r1', body: 'Seeded article' });
    await service.handleRecordDelete('kb_article', 'r0');
    const one = service.processRecordSync(MESSAGE);
    await settle();
    expect(calls).toEqual([]);

    service.settleEnablement(undefined);

    await expect(one).resolves.toBe('synced');
    await vi.waitFor(() => expect(vi.mocked(adapter.delete)).toHaveBeenCalledWith(['kb:r0'], expect.anything()));
    const upserted = vi.mocked(adapter.upsert).mock.calls.flatMap(([docs]) => docs.map((d) => d.id));
    expect(upserted).toEqual(['kb:r1', 'kb:r1']);
  });

  it('stopped before the reading (a boot that failed first): every waiting sync completes without one, and none waits after', async () => {
    const { service, calls } = setup({ runtimeComposed: true });

    await service.handleRecordUpsert('kb_article', { id: 'r1', body: 'Seeded article' });
    const one = service.processRecordSync(MESSAGE);
    const batch = service.processRecordSyncBatch([{ data: MESSAGE }]);
    await settle();

    service.stopBuilds();

    await expect(one).resolves.toBe('not-synced');
    await expect(batch).resolves.toEqual([{ ok: true, outcome: 'not-synced' }]);
    // A message taken after the stop does not wait either.
    await expect(service.processRecordSync(MESSAGE)).resolves.toBe('not-synced');
    await settle();
    expect(calls).toEqual([]);
  });

  it('control: a service a host mounts itself syncs at once, as it always did', async () => {
    const { service, adapter } = setup({ runtimeComposed: false });
    await service.handleRecordUpsert('kb_article', { id: 'r1', body: 'Seeded article' });
    expect(adapter.upsert).toHaveBeenCalledOnce();
    await expect(service.processRecordSync(MESSAGE)).resolves.toBe('synced');
  });
});

/** The earliest sweep a host can run: in its own `kernel:bootstrapped` handler, registered after the knowledge plugin's. */
class BootSweepPlugin implements Plugin {
  name = 'test.boot-sweep';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.service.knowledge'];
  constructor(private readonly order: string[], private readonly guards: Array<ReapGuard>) {}
  async init(): Promise<void> {}
  async start(ctx: PluginContext): Promise<void> {
    ctx.hook('kernel:bootstrapped', async () => {
      this.order.push(`sweep (guards: ${this.guards.length})`);
      for (const guard of this.guards) await guard('kb_article', [{ id: 'k1' }]);
    });
  }
}

describe('[#38479] the reap guard of an enabled runtime-composed service is registered before the first sweep', () => {
  it('registered at the reading, so a sweep at kernel:bootstrapped de-indexes before it deletes', async () => {
    const order: string[] = [];
    const guards: Array<ReapGuard> = [];
    const deletedDocs: string[] = [];
    const lifecycle = {
      registerReapGuard: vi.fn((object: string, guard: ReapGuard) => {
        order.push(`guard ${object}`);
        guards.push(guard);
      }),
    };
    const adapter: IKnowledgeAdapter = {
      id: 'vec',
      upsert: async () => undefined,
      delete: async (ids: string[]) => { deletedDocs.push(...ids); },
      search: async () => [],
    };
    const kernel = new LiteKernel();
    kernel.use({
      name: 'test.lifecycle-and-embedder',
      version: '1.0.0',
      async init(ctx: PluginContext) {
        ctx.registerService('lifecycle', lifecycle);
        ctx.registerService('embedder', { id: 'own', dimensions: 2, embed: async (t: string[]) => t.map(() => [1, 0]) });
      },
    } as Plugin);
    kernel.use(new KnowledgeServicePlugin({
      sources: [{ ...SOURCE, adapter: undefined }],
      deploymentAdapter: 'vec',
      runtimeComposed: { declared: false },
      buildAtBoot: false,
      reconcile: false,
    }));
    kernel.use({
      name: 'test.deployment-store',
      version: '1.0.0',
      dependencies: ['com.objectstack.service.knowledge'],
      async init() {},
      async start(ctx: PluginContext) {
        ctx.getService<KnowledgeService>('knowledge').registerAdapter('vec', adapter);
      },
    } satisfies Plugin);
    kernel.use(new BootSweepPlugin(order, guards));
    await kernel.bootstrap();

    expect(kernel.getService<KnowledgeService>('knowledge').heldReading()).toBeUndefined();
    expect(order).toEqual(['guard kb_article', 'sweep (guards: 1)']);
    expect(deletedDocs).toEqual(['kb:k1']);
    await kernel.shutdown();
  });
});
