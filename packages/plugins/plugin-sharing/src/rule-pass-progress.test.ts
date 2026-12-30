// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A whole-rule pass keeps its place, on a real stack: `ObjectKernel` with
 * `ObjectQLPlugin` over a better-sqlite3 FILE, so each case can stop one kernel
 * and boot the next on the same data.
 *
 * What is pinned: a boot goes on from the record the stopped pass had settled,
 * and reads the rule whole again in the background; the walk that takes access
 * away always reads every grant; whatever could make the records before the
 * place wrong (a bulk write, a changed rule, a switched-off rule, another pass)
 * resets it; a rule that names a day has none; a rule an app declares gets back
 * the grants a bulk write took when the process stopped before its re-grant,
 * also when it stopped at the commit of the transaction that made the write; the
 * runs that confirm a pass skip no record, and the pass is finished after them,
 * never over a newer write's mark; and keeping the place never fails a pass.
 *
 * The plugin reads small pages here, because the passes write their grants one by
 * one and that is nearly all the time. A pass over more than one page of the
 * product's own size is in `declared-rule-backfill.test.ts` on a booted stack, and
 * one that stops and goes on is in `unit-rule-pass.test.ts`.
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysLifecycleState } from '@objectstack/platform-objects/system';
import { SysSharingRulePass } from './objects/index.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import type { SharingRuleService } from './sharing-rule-service.js';
import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { ruleRegrantQueue } from './rule-hooks.js';
import { recomputeRuleRecipients } from './queue-hooks.js';
import { RULE_RECOMPUTE_ROW_CAP } from './bulk-recompute.js';
import { DeclaredRuleReconcileStopped } from './declared-rule-reconcile.js';
import { RulePassProgress, SHARING_RULE_PASS_OBJECT, inPassOrder } from './rule-pass-progress.js';
import { storingPersonRows } from './unit-row-storage.testkit.js';

// The long cases boot several kernels and write every grant one by one, and the
// Node 22 lane takes about seven times as long for them as a quiet machine.
vi.setConfig({ testTimeout: 240_000 });

/** Records per page. More than the 200 a unit rule's pass settles in one transaction, so a page still takes several. */
const PAGE = vi.hoisted(() => 250);
// The real service, built by the real plugin, with its own option for the page size.
vi.mock('./sharing-rule-service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./sharing-rule-service.js')>();
  return {
    ...real,
    SharingRuleService: class extends real.SharingRuleService {
      constructor(options: ConstructorParameters<typeof real.SharingRuleService>[0]) {
        super({ ...options, keysetPageSize: PAGE });
      }
    },
  };
});

const TASK = 'qa_place_task';
const DECLARED = 'qa_place_assignee';
const STORED = 'srule_place';
const ORG = 'org_place';
const READER = 'usr_reader';
const ASSIGNEE = 'usr_assignee';
const SYSTEM_CTX = { isSystem: true } as const;
const sys = (extra: Record<string, unknown> = {}) => ({ ...extra, context: SYSTEM_CTX }) as never;
/** Two pages and a bit, so a pass has a place to stop at between them. */
const RECORDS = 2 * PAGE + 20;
/** Tasks no rule shares. With them a write of every task is over the cap, so the grants go as a set and a re-grant is queued. */
const UNSHARED = RULE_RECOMPUTE_ROW_CAP;
const taskId = (i: number) => `tsk_${String(i).padStart(5, '0')}`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface Booted {
  kernel: ObjectKernel;
  ql: ObjectQL;
  driver: SqlDriver;
  sharing?: SharingServicePlugin;
  rules?: SharingRuleService;
  /** The pages of tasks the write walks read, by the id each starts after (`null`: the first). */
  taskPages: Array<string | null>;
  warnings: string[];
}

interface BootOptions {
  sharing?: boolean;
  declared?: boolean;
  condition?: string;
  /** Whom the declared rule shares with (default: each task's assignee). */
  sharedWith?: { type: string; value: string };
  /** The database stops answering reads of tasks after this id. */
  failAfter?: string;
}

/** The id a page of tasks starts after; `undefined` for any other read. */
function pageStart(object: string, query: string): string | null | undefined {
  if (object !== TASK || query.includes('"$in"') || !query.includes(`"limit":${PAGE}`)) return undefined;
  const starts = [...query.matchAll(/"\$gt":"(tsk_\d+)"/g)].map((m) => m[1]!).sort();
  return starts.at(-1) ?? null;
}

async function boot(file: string, opts: BootOptions = {}): Promise<Booted> {
  const taskPages: Booted['taskPages'] = [];
  const warnings: string[] = [];
  let driver!: SqlDriver;
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.place.driver', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) {
      const warn = ctx.logger.warn.bind(ctx.logger);
      ctx.logger.warn = ((message: string, ...rest: unknown[]) => { warnings.push(String(message)); warn(message, ...(rest as [])); }) as never;
      // Rows of people, for a unit too: how those follow a pass that stops is what these cases are about.
      driver = storingPersonRows(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }));
      const find = driver.find.bind(driver);
      driver.find = (async (object: string, query: unknown, options?: unknown) => {
        const start = pageStart(object, JSON.stringify(query));
        if (start !== undefined) {
          if (opts.failAfter !== undefined && start !== null && start >= opts.failAfter) throw new Error('the database is gone');
          taskPages.push(start);
        }
        return find(object, query as never, options as never);
      }) as typeof driver.find;
      ctx.registerService('driver.default', driver);
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.place.package', type: 'standard', version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.registerService('tenancy', { posture: 'isolated' });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => 'isolated');
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.rule-pass-progress', namespace: 'qa_place', version: '1.0.0', type: 'plugin', name: 'Rule pass progress',
        objects: [SysUser, SysMember, SysOrganization, SysLifecycleState, {
          name: TASK, label: 'Task', sharingModel: 'private',
          fields: {
            title: { type: 'text', label: 'Title' },
            due_on: { type: 'date', label: 'Due' },
            owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
            assignee_id: { type: 'lookup', reference: 'sys_user', label: 'Assignee' },
            organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
          },
        }],
        sharingRules: opts.declared ? [{
          name: DECLARED, label: 'Assignee', object: TASK, type: 'criteria',
          condition: opts.condition ?? 'record.assignee_id != null',
          sharedWith: opts.sharedWith ?? { type: 'field', value: 'assignee_id' }, accessLevel: 'edit',
        }] : [],
      });
    },
  } as Plugin);
  const sharing = opts.sharing === false ? undefined : new SharingServicePlugin({ registerShareLinkRoutes: false });
  if (sharing) await kernel.use(sharing);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const rules = sharing ? kernel.getService<SharingRuleService>('sharingRules') : undefined;
  return { kernel, ql, driver, sharing, rules, taskPages, warnings };
}

/** Boot, wait for what the boot left to the background, run `body`, stop. */
async function during<T>(file: string, opts: BootOptions, body: (b: Booted) => Promise<T>): Promise<T> {
  const booted = await boot(file, opts);
  try {
    if (booted.sharing) await booted.sharing.declaredRuleBackfillSettled();
    return await body(booted);
  } finally {
    await Promise.race([booted.kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }
}

const storedRule = {
  id: STORED, name: 'tasks_for_reader', label: 'Tasks for the reader', object_name: TASK, organization_id: ORG,
  criteria_json: JSON.stringify({ assignee_id: ASSIGNEE }), recipient_type: 'user', recipient_id: READER,
  access_level: 'read', active: true,
};

/** One organization, its people, `RECORDS` tasks no hook ever saw, `UNSHARED` more with no assignee and, with `stored`, one stored rule over them. */
async function seed(options: { stored?: boolean } = {}): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'os-rule-place-'));
  dirs.push(dir);
  const file = join(dir, 'place.db');
  await during(file, {}, async ({ ql }) => {
    await ql.insert('sys_organization', { id: ORG, name: ORG, slug: 'org-place' }, sys());
    for (const id of [READER, ASSIGNEE, 'usr_owner']) {
      await ql.insert('sys_user', { id, name: id, email: `${id}@place.test`, email_verified: true }, sys());
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, sys());
    }
    if (options.stored) await ql.insert('sys_sharing_rule', storedRule, sys());
  });
  await during(file, { sharing: false }, async ({ driver }) => {
    const total = RECORDS + UNSHARED;
    for (let from = 0; from < total; from += 100) {
      await driver.bulkCreate(TASK, Array.from({ length: Math.min(100, total - from) }, (_, i) => ({
        id: taskId(from + i), title: 't', owner_id: 'usr_owner', assignee_id: from + i < RECORDS ? ASSIGNEE : null, organization_id: ORG,
      })) as never);
    }
  });
  return file;
}

const granted = async (ql: ObjectQL, rule: string): Promise<Set<string>> => new Set(
  ((await ql.find('sys_record_share', sys({ where: { source: 'rule', source_id: rule }, fields: ['id', 'record_id'], limit: 20_000 }))) as any[])
    .map((g) => String(g.record_id)),
);
const place = async (ql: ObjectQL, rule: string): Promise<any> =>
  ((await ql.find(SHARING_RULE_PASS_OBJECT, sys({ where: { rule }, limit: 5 }))) as any[])[0];
const rewriteEveryTask = (ql: ObjectQL): Promise<unknown> =>
  ql.update(TASK, { title: 'bulk' }, sys({ where: { title: { $ne: 'none' } }, multi: true }));

/** The process stops before a queued re-grant runs: the queue drops it, and nothing waits for it any more. */
const loseQueuedRegrants = () =>
  vi.spyOn(ruleRegrantQueue, 'enqueue').mockImplementation((_task, onError) => onError?.(new Error('the process stopped')));

/** Settles once the background pass of a resumed rule, which starts at the first record, has finished. */
const background = async (b: Booted, rule: string): Promise<void> => {
  await vi.waitFor(async () => {
    expect(b.taskPages).toContain(null);
    expect((await place(b.ql, rule)).owed).toBeFalsy();
  }, { timeout: 30_000, interval: 50 });
};

describe('a stored rule\'s pass at boot goes on from where it stopped', () => {
  it('settles the rest first, then reads the rule whole in the background; the next boot starts at the first record', async () => {
    const file = await seed({ stored: true });
    await during(file, { failAfter: taskId(PAGE - 1) }, async ({ ql }) => {
      expect(await place(ql, STORED)).toMatchObject({ settled_through: taskId(PAGE - 1) });
      expect((await granted(ql, STORED)).size).toBe(PAGE);
      // A record before the place loses its grant, and one after it has a
      // grant nobody owes: the first is the background's, the second the boot's.
      await ql.delete('sys_record_share', sys({ where: { source_id: STORED, record_id: taskId(3) }, multi: true }));
      await ql.insert('sys_record_share', {
        object_name: TASK, record_id: taskId(5), recipient_type: 'user', recipient_id: 'usr_owner',
        access_level: 'read', source: 'rule', source_id: STORED, organization_id: ORG,
      }, sys());
    });

    const evaluated = vi.spyOn(RulePassProgress.prototype, 'begin');
    await during(file, {}, async (b) => {
      await vi.waitFor(() => expect(evaluated).toHaveBeenCalledTimes(2), { timeout: 30_000, interval: 50 });
      await background(b, STORED);
      // The boot's pass read the pages after the place, and every page to confirm
      // what it wrote; then the background's read them all.
      expect(b.taskPages.slice(0, 4)).toEqual([taskId(PAGE - 1), taskId(2 * PAGE - 1), taskId(RECORDS - 1), null]);
      expect(b.taskPages.filter((start) => start === null).length).toBeGreaterThanOrEqual(2);
      expect(await granted(b.ql, STORED)).toEqual(new Set(Array.from({ length: RECORDS }, (_, i) => taskId(i))));
      const strays = await b.ql.find('sys_record_share', sys({ where: { source_id: STORED, recipient_id: 'usr_owner' } }));
      expect(strays).toHaveLength(0);
    });
    evaluated.mockRestore();

    await during(file, {}, async ({ taskPages, ql }) => {
      expect(taskPages[0]).toBeNull();
      expect(await place(ql, STORED)).toMatchObject({ settled_through: null });
    });
  });

  it('does not use a place reached for the rule as it was before', async () => {
    const file = await seed({ stored: true });
    await during(file, { failAfter: taskId(PAGE - 1) }, async () => undefined);
    // Changed where no hook runs: only the version tells the place is stale.
    await during(file, { sharing: false }, async ({ driver }) => {
      await driver.execute('update sys_sharing_rule set recipient_id = ? where id = ?', ['usr_owner', STORED]);
    });
    await during(file, {}, async ({ ql, taskPages }) => {
      expect(taskPages[0]).toBeNull();
      const grants = await ql.find('sys_record_share', sys({ where: { source_id: STORED, recipient_id: 'usr_owner' }, fields: ['id'], limit: 20_000 }));
      expect(grants).toHaveLength(RECORDS);
      expect(await granted(ql, STORED)).toHaveProperty('size', RECORDS);
    });
  });

  it('switching the rule off drops the place, so switching it on again starts at the first record', async () => {
    const file = await seed({ stored: true });
    await during(file, { failAfter: taskId(PAGE - 1) }, async ({ ql }) => {
      await ql.update('sys_sharing_rule', { id: STORED, active: false }, sys());
      await vi.waitFor(async () => expect((await granted(ql, STORED)).size).toBe(0), { timeout: 20_000 });
      expect(await place(ql, STORED)).toMatchObject({ settled_through: null, version: null });
      expect((await place(ql, STORED)).owed).toBeFalsy();
    });
  });
});

describe('a rule an app declares', () => {
  it('gets back the grants a bulk write took when the process stopped before the re-grant', async () => {
    const file = await seed();
    await during(file, { declared: true }, async ({ ql }) => {
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
      const lost = loseQueuedRegrants();
      await rewriteEveryTask(ql);
      expect(lost).toHaveBeenCalledTimes(1);
      lost.mockRestore();
      expect((await granted(ql, DECLARED)).size).toBe(0);
    });
    await during(file, { declared: true }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [DECLARED], current: [] });
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
    });
    await during(file, { declared: true }, async ({ taskPages, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [], current: [DECLARED] });
      expect(taskPages).toEqual([]);
    });
  });

  it('goes on from the place its grant half reached, and records its version at the end', async () => {
    const file = await seed();
    await during(file, { declared: true, failAfter: taskId(PAGE - 1) }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ failed: [DECLARED] });
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: taskId(PAGE - 1) });
    });
    await during(file, { declared: true }, async ({ ql, sharing, taskPages }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [DECLARED] });
      expect(taskPages[0]).toBe(taskId(PAGE - 1));
      // The run that confirms what the pass wrote has no place: it reads every record.
      expect(taskPages.slice(taskPages.indexOf(null))).toEqual([null, taskId(PAGE - 1), taskId(2 * PAGE - 1), taskId(RECORDS - 1)]);
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
    });
  });

  it('a bulk write after the place starts the pass at the first record', async () => {
    const file = await seed();
    await during(file, { declared: true, failAfter: taskId(PAGE - 1) }, async ({ ql }) => {
      expect((await granted(ql, DECLARED)).size).toBe(PAGE);
      const lost = loseQueuedRegrants();
      await rewriteEveryTask(ql);
      lost.mockRestore();
      expect((await granted(ql, DECLARED)).size).toBe(0);
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: null });
    });
    await during(file, { declared: true }, async ({ ql, taskPages }) => {
      expect(taskPages[0]).toBeNull();
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
    });
  });

  it('keeps no place for a condition that names a day', async () => {
    const file = await seed();
    const condition = 'record.assignee_id != null && record.title > "2020-01-01"';
    await during(file, { declared: true, condition, failAfter: taskId(PAGE - 1) }, async ({ ql }) => {
      expect((await granted(ql, DECLARED)).size).toBe(PAGE);
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: null });
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
    });
    await during(file, { declared: true, condition }, async ({ ql, taskPages }) => {
      expect(taskPages[0]).toBeNull();
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
    });
  });
});

describe('a rule shared with a business unit', () => {
  const UNIT = 'bu_place';
  const shared = { declared: true, sharedWith: { type: 'business_unit', value: UNIT } } as const;
  const joins = (ql: ObjectQL, user: string, extra: Record<string, unknown> = {}) => ql.insert('sys_business_unit_member', {
    id: `bum_${user}`, business_unit_id: UNIT, user_id: user, organization_id: ORG, ...extra,
  }, sys());
  const heldBy = async (ql: ObjectQL, user: string): Promise<number> => (await ql.find('sys_record_share', sys({
    where: { source_id: DECLARED, recipient_id: user }, fields: ['id'], limit: 20_000,
  }))).length;

  it('reaches a person who joined just before the process stopped', async () => {
    const file = await seed();
    await during(file, shared, async ({ ql }) => {
      await ql.insert('sys_business_unit', { id: UNIT, name: UNIT, organization_id: ORG, active: true }, sys());
      await joins(ql, READER);
      await ruleRegrantQueue.whenIdle();
      expect(await heldBy(ql, READER)).toBe(RECORDS);
      const lost = loseQueuedRegrants();
      await joins(ql, ASSIGNEE);
      expect(lost).toHaveBeenCalled();
      lost.mockRestore();
      expect(await heldBy(ql, ASSIGNEE)).toBe(0);
    });
    await during(file, shared, async ({ ql }) => {
      expect(await heldBy(ql, ASSIGNEE)).toBe(RECORDS);
      expect(await heldBy(ql, READER)).toBe(RECORDS);
    });
  });

  it('reaches a person who joined while one pass of the rule ran and another was already queued', async () => {
    const file = await seed();
    await during(file, shared, async ({ ql }) => {
      await ql.insert('sys_business_unit', { id: UNIT, name: UNIT, organization_id: ORG, active: true }, sys());
      await joins(ql, READER);
      await ruleRegrantQueue.whenIdle();
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      ruleRegrantQueue.enqueue(() => held);
      await rewriteEveryTask(ql); // the pass that will run
      await joins(ql, 'usr_owner'); // the pass that waits behind it
      const begin = RulePassProgress.prototype.begin;
      const joined = vi.fn();
      vi.spyOn(RulePassProgress.prototype, 'begin').mockImplementationOnce(async function (this: RulePassProgress, r, v, o) {
        const pass = await begin.call(this, r, v, o);
        return pass && {
          ...pass,
          settled: async (id: string) => {
            await joins(ql, ASSIGNEE);
            joined();
            await pass.settled(id);
            throw new DeclaredRuleReconcileStopped();
          },
        };
      }).mockRejectedValue(new Error('the process stopped'));
      release();
      await ruleRegrantQueue.whenIdle();
      vi.restoreAllMocks();
      expect(joined).toHaveBeenCalledTimes(1);
      expect(await heldBy(ql, ASSIGNEE)).toBe(0);
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: null });
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
    });
    await during(file, shared, async ({ ql }) => {
      expect(await heldBy(ql, ASSIGNEE)).toBe(RECORDS);
      expect(await heldBy(ql, READER)).toBe(RECORDS);
    });
  });

  it('reaches a person whose membership began while nothing ran, on the records before the place too', async () => {
    const file = await seed();
    await during(file, shared, async ({ ql, rules, driver }) => {
      await ql.insert('sys_business_unit', { id: UNIT, name: UNIT, organization_id: ORG, active: true }, sys());
      await joins(ql, READER);
      await joins(ql, ASSIGNEE, { effective_from: new Date(Date.now() + 3_600_000).toISOString() });
      await ruleRegrantQueue.whenIdle();
      await vi.waitFor(async () => expect(await ql.find('sys_lifecycle_state', sys({ where: { id: 'sharing_passed_dates' } }))).toHaveLength(1), { timeout: 5_000 });
      // The rule stands at the end of its first page, with the person not in the unit yet.
      await ql.delete('sys_record_share', sys({ where: { source_id: DECLARED, record_id: { $gt: taskId(PAGE - 1) } }, multi: true }));
      const version = vi.fn();
      const begin = RulePassProgress.prototype.begin;
      const spy = vi.spyOn(RulePassProgress.prototype, 'begin').mockImplementation(async function (this: RulePassProgress, r, v, o) {
        version(v);
        const pass = await begin.call(this, r, v, o);
        return pass && { ...pass, settled: async (id: string) => { await pass.settled(id); throw new DeclaredRuleReconcileStopped(); } };
      });
      await expect(rules!.evaluateRule(DECLARED, SYSTEM_CTX as never)).rejects.toBeInstanceOf(DeclaredRuleReconcileStopped);
      spy.mockRestore();
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: taskId(PAGE - 1), version: version.mock.calls[0]![0] });
      expect(await heldBy(ql, ASSIGNEE)).toBe(0);
      // The date passes after the last pass over passed dates and before the next
      // boot, with no hook to hear it.
      await driver.update('sys_business_unit_member', `bum_${ASSIGNEE}`, { effective_from: new Date().toISOString() });
    });
    await during(file, shared, async ({ ql, taskPages }) => {
      expect(taskPages[0]).toBe(taskId(PAGE - 1));
      await vi.waitFor(async () => expect(await heldBy(ql, ASSIGNEE)).toBe(RECORDS), { timeout: 30_000, interval: 100 });
      expect(await heldBy(ql, READER)).toBe(RECORDS);
    });
  });
});

/** The table on a real engine over in-memory SQLite. */
async function table() {
  const engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.rule-pass', name: 'rule pass', version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysSharingRulePass],
  } as never);
  await engine.syncSchemas();
  open.push(engine);
  const rows = (): Promise<any[]> => engine.find(SHARING_RULE_PASS_OBJECT, sys({ where: {} }));
  return { engine, rows };
}
const open: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const engine of open.splice(0)) await engine.destroy();
});

/** The process stops with the commit of the open transaction: nothing that waits for it runs. */
const stopAtCommit = (ql: ObjectQL) => vi.spyOn(ql, 'runAwaitedAfterOpenUnitsCommit').mockResolvedValue(undefined);

describe('a change made inside a transaction', () => {
  const UNIT = 'bu_place_tx';
  const shared = { declared: true, sharedWith: { type: 'business_unit', value: UNIT } } as const;
  const join = (ql: ObjectQL, user: string) => ql.insert('sys_business_unit_member', {
    id: `bum_${user}`, business_unit_id: UNIT, user_id: user, organization_id: ORG,
  }, sys());
  const heldBy = async (ql: ObjectQL, user: string): Promise<number> => (await ql.find('sys_record_share', sys({
    where: { source_id: DECLARED, recipient_id: user }, fields: ['id'], limit: 20_000,
  }))).length;
  const owed = async (ql: ObjectQL): Promise<boolean> => Boolean((await place(ql, DECLARED)).owed);
  /** A unit READER is in, its rule settled. */
  const staffed = async (ql: ObjectQL): Promise<void> => {
    await ql.insert('sys_business_unit', { id: UNIT, name: UNIT, organization_id: ORG, active: true }, sys());
    await join(ql, READER);
    await ruleRegrantQueue.whenIdle();
    expect(await heldBy(ql, READER)).toBe(RECORDS);
    expect(await owed(ql)).toBe(false);
  };

  it.each([
    ['a bulk write', (ql: ObjectQL) => rewriteEveryTask(ql), 0],
    ['a person joining', (ql: ObjectQL) => join(ql, ASSIGNEE), RECORDS],
  ])('%s: the owed pass commits with it, so a process that stops at the commit gives every grant back', async (_name, write, left) => {
    const file = await seed();
    await during(file, shared, async ({ ql }) => {
      await staffed(ql);
      const stopped = stopAtCommit(ql);
      await ql.transaction(async () => { await write(ql); });
      expect(stopped).toHaveBeenCalled();
      expect(ruleRegrantQueue.pending).toBe(0);
      expect(await heldBy(ql, READER)).toBe(left);
      expect(await owed(ql)).toBe(true);
    });
    await during(file, shared, async ({ ql }) => {
      expect(await heldBy(ql, READER)).toBe(RECORDS);
      expect(await heldBy(ql, ASSIGNEE)).toBe(left === 0 ? 0 : RECORDS);
      expect(await owed(ql)).toBe(false);
    });
  });

  it('the repeat after the commit clears the mark, unless a newer write set it while the repeat ran', async () => {
    const file = await seed();
    await during(file, shared, async ({ ql }) => {
      await staffed(ql);
      await ql.transaction(async () => { await rewriteEveryTask(ql); });
      await ruleRegrantQueue.whenIdle();
      expect(await heldBy(ql, READER)).toBe(RECORDS);
      expect(await owed(ql)).toBe(false);

      // The re-grant the repeat queued has settled and confirmed everything
      // when a person joins, and the process stops before the join's own pass.
      const begin = RulePassProgress.prototype.begin;
      const joined = vi.fn();
      vi.spyOn(RulePassProgress.prototype, 'begin').mockImplementationOnce(async function (this: RulePassProgress, r, v, o) {
        const pass = await begin.call(this, r, v, o);
        return pass && {
          ...pass,
          finish: async (stillOwed?: boolean) => {
            const lost = loseQueuedRegrants();
            await join(ql, ASSIGNEE);
            lost.mockRestore();
            joined();
            await pass.finish(stillOwed);
          },
        };
      });
      await ql.transaction(async () => { await rewriteEveryTask(ql); });
      await ruleRegrantQueue.whenIdle();
      vi.restoreAllMocks();
      expect(joined).toHaveBeenCalledTimes(1);
      expect(await heldBy(ql, READER)).toBe(RECORDS);
      expect(await heldBy(ql, ASSIGNEE)).toBe(0);
      expect(await owed(ql)).toBe(true);
    });
    await during(file, shared, async ({ ql }) => {
      expect(await heldBy(ql, ASSIGNEE)).toBe(RECORDS);
      expect(await owed(ql)).toBe(false);
    });
  });

  it('a rollback takes the mark with it', async () => {
    const file = await seed();
    await during(file, shared, async ({ ql }) => {
      await staffed(ql);
      await expect(ql.transaction(async () => {
        await rewriteEveryTask(ql);
        throw new Error('rolled back');
      })).rejects.toThrow('rolled back');
      expect(await heldBy(ql, READER)).toBe(RECORDS);
      expect(await owed(ql)).toBe(false);
    });
  });
});

describe('a pass that confirms the grants it wrote', () => {
  const loseGrants = (ql: ObjectQL) => ql.delete('sys_record_share', sys({ where: { source_id: DECLARED, record_id: { $gt: taskId(PAGE - 1) } }, multi: true }));

  it('inside a transaction it is finished only when it has confirmed them after the commit', async () => {
    const file = await seed();
    await during(file, { declared: true }, async ({ ql, rules }) => {
      const evaluate = () => ql.transaction(async () => { await rules!.evaluateRule(DECLARED, SYSTEM_CTX as never); });
      await loseGrants(ql);
      await evaluate();
      expect((await place(ql, DECLARED)).owed).toBeFalsy();

      // It cannot confirm them: nobody hears it after the commit, and the rule stays owed.
      await loseGrants(ql);
      const now = vi.spyOn(rules as any, 'projectionsNow').mockRejectedValueOnce(new Error('unreadable'));
      await evaluate();
      expect(now).toHaveBeenCalledTimes(1);
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
      await evaluate();
      expect((await place(ql, DECLARED)).owed).toBeFalsy();

      await loseGrants(ql);
      const stopped = stopAtCommit(ql);
      await evaluate();
      stopped.mockRestore();
      expect(await place(ql, DECLARED)).toMatchObject({ settled_through: taskId(RECORDS - 1) });
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
      // What the reading that never ran would have withdrawn.
      await ql.insert('sys_record_share', {
        object_name: TASK, record_id: taskId(5), recipient_type: 'user', recipient_id: 'usr_owner',
        access_level: 'edit', source: 'rule', source_id: DECLARED, organization_id: ORG,
      }, sys());
    });
    await during(file, { declared: true }, async ({ ql }) => {
      expect(await ql.find('sys_record_share', sys({ where: { source_id: DECLARED, recipient_id: 'usr_owner' } }))).toHaveLength(0);
      expect((await granted(ql, DECLARED)).size).toBe(RECORDS);
      expect((await place(ql, DECLARED)).owed).toBeFalsy();
    });
  });

  it('a pass the shutdown ends reads nothing again, reports nothing, and keeps its place', async () => {
    const file = await seed({ stored: true });
    await during(file, {}, async ({ ql, sharing, rules, taskPages, warnings }) => {
      await ql.delete('sys_record_share', sys({ where: { source_id: STORED }, multi: true }));
      const begin = RulePassProgress.prototype.begin;
      const spy = vi.spyOn(RulePassProgress.prototype, 'begin').mockImplementation(async function (this: RulePassProgress, r, v, o) {
        const pass = await begin.call(this, r, v, o);
        return pass && { ...pass, settled: async (id: string) => { await pass.settled(id); (sharing as any).stopping = true; } };
      });
      const reported = vi.spyOn((rules as any).logger, 'error');
      const [pages, said] = [taskPages.length, warnings.length];
      await expect(rules!.evaluateRule(STORED, SYSTEM_CTX as never)).rejects.toBeInstanceOf(DeclaredRuleReconcileStopped);
      spy.mockRestore();
      expect(taskPages.slice(pages)).toEqual([null]);
      expect(warnings.slice(said)).toEqual([]);
      expect(reported).not.toHaveBeenCalled();
      expect(await place(ql, STORED)).toMatchObject({ settled_through: taskId(PAGE - 1) });
      expect((await place(ql, STORED)).owed).toBeTruthy();
    });
  });

  it('a pass of one organization that is ended or cannot confirm its grants leaves the rule owed a whole one', async () => {
    const file = await seed();
    await during(file, { declared: true }, async ({ ql, rules }) => {
      const reconcile = (shouldStop?: () => boolean) => rules!.reconcileDeclaredRule(DECLARED, { organization: ORG, shouldStop });
      expect(await reconcile()).toMatchObject({ grantsCreated: 0 });
      expect((await place(ql, DECLARED)).owed).toBeFalsy();
      await expect(reconcile(() => true)).rejects.toBeInstanceOf(DeclaredRuleReconcileStopped);
      expect((await place(ql, DECLARED)).owed).toBeTruthy();

      await rules!.evaluateRule(DECLARED, SYSTEM_CTX as never);
      expect((await place(ql, DECLARED)).owed).toBeFalsy();
      await loseGrants(ql);
      vi.spyOn(rules as any, 'projectionsNow').mockRejectedValueOnce(new Error('unreadable'));
      await expect(reconcile()).rejects.toThrow('unreadable');
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
    });
  });

  it('a switched-off declared rule is released, unless a newer write called for a pass while the switch was read', async () => {
    const file = await seed();
    await during(file, { declared: true }, async ({ ql, rules }) => {
      const service = rules as any;
      await rules!.oweWholePass([DECLARED]);
      vi.spyOn(service, 'declaredRules').mockResolvedValueOnce([]);
      await rules!.reconcileDeclaredRuleActivation(DECLARED);
      expect((await place(ql, DECLARED)).owed).toBeFalsy();
      expect((await granted(ql, DECLARED)).size).toBe(0);

      vi.spyOn(service, 'declaredRules').mockImplementationOnce(async () => {
        await rules!.oweWholePass([DECLARED]);
        return [];
      });
      await rules!.reconcileDeclaredRuleActivation(DECLARED);
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
    });
  });

  it('a declared rule switched on inside a transaction stays owed until the repeat after its commit has run', async () => {
    const file = await seed();
    await during(file, { declared: true }, async ({ ql, rules }) => {
      // The process stops after everything the switch left for the commit but the last, the repeat.
      const waiting: Array<() => Promise<void>> = [];
      const stopped = vi.spyOn(ql, 'runAwaitedAfterOpenUnitsCommit').mockImplementation(async (body) => { waiting.push(body); });
      await ql.transaction(async () => { await rules!.reconcileDeclaredRuleActivation(DECLARED); });
      stopped.mockRestore();
      expect(waiting.length).toBeGreaterThan(0);
      for (const body of waiting.slice(0, -1)) await body();
      expect((await place(ql, DECLARED)).owed).toBeTruthy();
      await ql.transaction(async () => { await rules!.reconcileDeclaredRuleActivation(DECLARED); });
      expect((await place(ql, DECLARED)).owed).toBeFalsy();
    });
  });
});

it('a queue change records the owed pass each time, also when a pass of the rule is queued already', async () => {
  const enqueue = vi.spyOn(ruleRegrantQueue, 'enqueue').mockImplementation(() => {});
  const calls: string[] = [];
  const oweWholePass = vi.fn(async () => { calls.push('owed'); });
  const service = {
    listEveryRule: async () => [], evaluateRule: async () => undefined, oweWholePass,
    revokeRuleGrantsForRetiredRecipients: async () => { calls.push('withdrawn'); return 0; },
  };
  const rule = { id: 'srule_queue_place', recipient_type: 'queue' } as unknown as SharingRuleRow;
  const write = (timing = {}) =>
    recomputeRuleRecipients(service, [rule], undefined, { cause: 'c', object: 'sys_queue_member', event: 'afterInsert' }, timing);
  await write();
  await write();
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(oweWholePass.mock.calls).toEqual([[[rule.id]], [[rule.id]]]);
  // Before anything is withdrawn, and inside a transaction too, where nothing is queued yet.
  await write({ beforeCommit: true });
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(calls).toEqual(['owed', 'withdrawn', 'owed', 'withdrawn', 'owed', 'withdrawn']);
  enqueue.mock.calls[0]![1]?.(new Error('the process stopped'));
});

describe('the row', () => {
  it('is written by the pass that holds it: one that was overtaken, or reset, writes no place', async () => {
    const { engine, rows } = await table();
    const passes = new RulePassProgress(engine);
    const first = (await passes.begin('r', 'v'))!;
    await first.settled('a');
    const second = (await passes.begin('r', 'v', { resume: true }))!;
    expect(second.after).toBe('a');
    await first.settled('z');
    await first.finish();
    expect((await rows())[0]).toMatchObject({ owed: true, settled_through: 'a' });
    await second.settled('b');
    await passes.owe(['r']);
    await second.settled('c');
    await second.finish();
    expect((await rows())[0]).toMatchObject({ owed: true, settled_through: null });
    expect((await passes.begin('r', 'v', { resume: true }))!.after).toBeUndefined();
  });

  it('is read again when a write resets it while a pass takes it', async () => {
    const { engine, rows } = await table();
    const passes = new RulePassProgress(engine);
    await (await passes.begin('r', 'v'))!.settled('a');
    const find = engine.find.bind(engine);
    vi.spyOn(engine, 'find').mockImplementationOnce(async (o, q) => {
      const answer = await find(o, q);
      await passes.owe(['r']);
      return answer;
    });
    const pass = (await passes.begin('r', 'v', { resume: true }))!;
    expect(pass.after).toBeUndefined();
    expect((await rows())[0]).toMatchObject({ settled_through: null });
  });

  it('carries the records that changed before the place, and asks for another pass when some did', async () => {
    const { engine, rows } = await table();
    const passes = new RulePassProgress(engine);
    await (await passes.begin('r', 'v'))!.settled('a', 2);
    const pass = (await passes.begin('r', 'v', { resume: true }))!;
    expect(pass.recordsChangedBefore).toBe(2);
    await pass.settled('b', 1);
    expect((await rows())[0]).toMatchObject({ records_changed: 3 });
    await pass.finish(true);
    expect((await rows())[0]).toMatchObject({ owed: true, settled_through: null, records_changed: 0 });
  });

  it('never fails the pass: a store that refuses every write is reported, not thrown', async () => {
    const { engine } = await table();
    const warn = vi.fn();
    const passes = new RulePassProgress(engine, { warn });
    const pass = (await passes.begin('r', 'v'))!;
    vi.spyOn(engine, 'update').mockRejectedValue(new Error('read only'));
    await pass.settled('a');
    await pass.settled('b');
    await pass.finish();
    expect(warn).toHaveBeenCalledTimes(1);
    await passes.owe(['r']);
    await passes.release('r', (await passes.holder('r'))!);
    expect(await passes.begin('r', 'v')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('owe adds no row, because it runs in the transaction of the write that calls for the pass', async () => {
    const { engine, rows } = await table();
    const warn = vi.fn();
    await new RulePassProgress(engine, { warn }).owe(['r']);
    expect(await rows()).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('ensure adds the missing rows in one write, and one by one when another process added one of them', async () => {
    const { engine, rows } = await table();
    const insert = vi.spyOn(engine, 'insert');
    const passes = new RulePassProgress(engine);
    const added = async (rules: string[]) => {
      insert.mockClear();
      await passes.ensure(rules, new Map());
      return insert.mock.calls.map(([, data]) => (Array.isArray(data) ? data.length : 1));
    };
    expect(await added(['a', 'b', 'c'])).toEqual([3]);
    expect(await added(['c', 'd', 'e'])).toEqual([3, 1, 1, 1]);
    expect((await rows()).map((row) => row.rule).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('orders a boot: owed first, then never finished, then finished longest ago', () => {
    const row = (rule: string, owed: boolean, finishedAt: number | null) => [rule, { rule, owed, finishedAt }] as const;
    const rows = new Map([row('new', false, 30), row('old', false, 10), row('owed', true, 40)]);
    expect(inPassOrder(['new', 'old', 'never', 'owed', 'never2'], (r) => r, rows)).toEqual(['owed', 'never', 'never2', 'old', 'new']);
  });
});
