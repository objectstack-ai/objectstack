// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The declared-rule grant backfill on a real stack: `ObjectKernel` with
 * `ObjectQLPlugin` over a better-sqlite3 FILE, the `isolated` posture, and a
 * package's declared `field` rule on a private task object, the shape of the
 * platform's own `sys_task_assignee` rule.
 *
 * The rows are written by a first kernel that composes no sharing service, so
 * no write hook ever reached them: exactly what the backfill owes. Each case
 * then boots a kernel WITH the sharing service on the same file.
 *
 * What is pinned: the grant half runs after `kernel:listening` and the boot
 * does not wait for it; a changed version's revoke half runs before it; the
 * pass runs once per declared-rule version (a recorded version skips it, a
 * changed declaration re-runs it, and the recorded version is removed before a
 * changed pass starts); it reconciles across every organization in pages of
 * rows, never in queries per organization; a failed read revokes nothing; one
 * organization's failure stays in that organization and leaves the version
 * unrecorded; a task assigned or reassigned while the pass runs ends with the
 * grants its current assignee is owed and no other; markers follow the
 * declarations and a released stored row of a declared rule's name; and while
 * the pass is pending a read is narrower, never wider.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, ObjectQLPlugin, assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SharingServicePlugin } from './sharing-plugin.js';
import { DECLARED_RULE_RECONCILE_PAGE } from './declared-rule-reconcile.js';
import { DECLARED_RULE_BACKFILL_OBJECT, declaredRuleVersion, prepareDeclaredRuleBackfill } from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';

const TASK = 'qa_bootfill_task';
const RULE = 'qa_bootfill_task_assignee';
const SYSTEM_CTX = { isSystem: true } as const;
const pad = (i: number) => String(i).padStart(5, '0');
const orgId = (i: number) => `org_bootfill_${pad(i)}`;
const taskId = (i: number, k: number) => `tsk_bootfill_${pad(i)}_${k}`;
const assigneeId = (i: number) => `usr_bootfill_assignee_${pad(i)}`;
const ownerId = (i: number) => `usr_bootfill_owner_${pad(i)}`;
const as = (userId: string, organizationId: string) => ({ userId, tenantId: organizationId, positions: [], permissions: [] });

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface Booted {
  kernel: ObjectKernel;
  ql: ObjectQL;
  sharing?: SharingServicePlugin;
  /** Driver `find` calls, each as its object and serialized query. */
  finds: Array<{ object: string; query: string }>;
}

interface BootOptions {
  sharing: boolean;
  /** The declared rule's access level: changing it changes the rule's version. */
  accessLevel?: 'read' | 'edit';
  /** The declared rule's condition: changing it changes the rule's version. */
  condition?: string;
  /** Declare no sharing rule at all. */
  noRule?: boolean;
  /** The tenancy posture (default `isolated`). */
  posture?: 'isolated' | 'single';
  /** Called before every driver `find`, awaited: a test's fault or pause. */
  onFind?: (object: string, query: string) => Promise<void> | void;
  extra?: Plugin;
}

async function boot(file: string, opts: BootOptions): Promise<Booted> {
  const finds: Booted['finds'] = [];
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.bootfill.driver', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) {
      const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
      const find = driver.find.bind(driver);
      driver.find = (async (object: string, query: unknown, options?: unknown) => {
        const serialized = JSON.stringify(query);
        finds.push({ object, query: serialized });
        await opts.onFind?.(object, serialized);
        return find(object, query as never, options as never);
      }) as typeof driver.find;
      ctx.registerService('driver.default', driver);
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.bootfill.posture', type: 'standard', version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      const posture = opts.posture ?? 'isolated';
      ctx.registerService('tenancy', { posture });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => posture);
    },
  } as Plugin);
  await kernel.use({
    name: 'test.bootfill.package', type: 'standard', version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.declared-rule-backfill', namespace: 'qa_bootfill', version: '1.0.0', type: 'plugin',
        name: 'Declared rule backfill',
        objects: [SysUser, SysMember, SysOrganization, {
          name: TASK, label: 'Task', sharingModel: 'private',
          fields: {
            title: { type: 'text', label: 'Title' },
            owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
            assignee_id: { type: 'lookup', reference: 'sys_user', label: 'Assignee' },
            organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
          },
        }],
        sharingRules: opts.noRule ? [] : [{
          name: RULE, label: 'Task assignee', object: TASK, type: 'criteria',
          condition: opts.condition ?? 'record.assignee_id != null',
          sharedWith: { type: 'field', value: 'assignee_id' },
          accessLevel: opts.accessLevel ?? 'edit',
        }],
      });
    },
  } as Plugin);
  if (opts.extra) await kernel.use(opts.extra);
  const sharing = opts.sharing ? new SharingServicePlugin({ registerShareLinkRoutes: false }) : undefined;
  if (sharing) await kernel.use(sharing);
  await kernel.bootstrap();
  return { kernel, ql: kernel.getService<ObjectQL>('objectql'), sharing, finds };
}

const shutdown = (kernel: ObjectKernel) =>
  Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);

/** Boot with the sharing service, wait for the background backfill, run `body`, shut down. */
async function withBackfilledBoot<T>(file: string, opts: Omit<BootOptions, 'sharing'>, body: (b: Booted) => Promise<T>): Promise<T> {
  const booted = await boot(file, { ...opts, sharing: true });
  try {
    await booted.sharing!.declaredRuleBackfillSettled();
    return await body(booted);
  } finally {
    await shutdown(booted.kernel);
  }
}

/**
 * `organizations` organizations, each with an owner and an assignee and two
 * tasks the owner owns and the assignee is assigned, written by a kernel with
 * no sharing service.
 */
async function seed(organizations: number): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'os-bootfill-'));
  dirs.push(dir);
  const file = join(dir, 'boot.db');
  const { kernel, ql } = await boot(file, { sharing: false });
  for (let i = 0; i < organizations; i++) {
    await ql.insert('sys_organization', { id: orgId(i), name: orgId(i), slug: orgId(i).replace(/_/g, '-') }, { context: SYSTEM_CTX } as never);
    for (const user of [ownerId(i), assigneeId(i)]) {
      await ql.insert('sys_user', { id: user, name: user, email: `${user}@bootfill.test`, email_verified: true }, { context: SYSTEM_CTX } as never);
    }
    for (let k = 0; k < 2; k++) {
      await ql.insert(TASK, {
        id: taskId(i, k), title: `task ${i}.${k}`, owner_id: ownerId(i), assignee_id: assigneeId(i), organization_id: orgId(i),
      }, { context: { isSystem: true, tenantId: orgId(i) } } as never);
    }
  }
  await shutdown(kernel);
  return file;
}

type Grant = { id: string; record_id: string; recipient_id: string; access_level: string; organization_id: string };
const ruleGrants = async (ql: ObjectQL): Promise<Grant[]> =>
  (await ql.find('sys_record_share', {
    where: { source: 'rule', source_id: RULE }, limit: 100_000, context: SYSTEM_CTX,
  } as never)) as Grant[];
const markers = async (ql: ObjectQL) =>
  (await ql.find(DECLARED_RULE_BACKFILL_OBJECT, { where: { rule: RULE }, context: SYSTEM_CTX } as never)) as Array<{ rule: string; version: string }>;
/** The rule's criteria sweeps: reads of the task object filtered on the rule's column. */
const sweeps = (finds: Booted['finds']) => finds.filter((f) => f.object === TASK && f.query.includes('assignee_id'));

describe('declared-rule backfill: once per rule version, across every organization', () => {
  // More organizations than one page of the boot's organization walk (500),
  // and more matched rows and grants than one page of the reconcile.
  const ORGANIZATIONS = 520;
  const pages = Math.ceil((ORGANIZATIONS * 2) / DECLARED_RULE_RECONCILE_PAGE) + 1;
  let file: string;

  beforeAll(async () => {
    expect(ORGANIZATIONS * 2).toBeGreaterThan(DECLARED_RULE_RECONCILE_PAGE);
    file = await seed(ORGANIZATIONS);
  }, 120_000);

  it('writes every assignee grant on the first boot, in its task\'s organization, in pages of rows, not queries per organization', async () => {
    await withBackfilledBoot(file, {}, async ({ ql, finds }) => {
      const grants = await ruleGrants(ql);
      const byRecord = new Map(grants.map((g) => [g.record_id, g]));
      expect(grants).toHaveLength(ORGANIZATIONS * 2);
      for (let i = 0; i < ORGANIZATIONS; i++) {
        for (let k = 0; k < 2; k++) {
          expect(byRecord.get(taskId(i, k))).toMatchObject({
            recipient_id: assigneeId(i), access_level: 'edit', organization_id: orgId(i),
          });
        }
      }
      // Counted, not timed: the reads of the rule's object and of its grants
      // each grow with pages of rows, and neither with the number of
      // organizations. Per page: the sweep, the fresh read of those records
      // and the re-check of the ones written to (three reads at most). The
      // pass wrote grants, so a second run of both halves confirms them: per
      // page of grants the records under them, per page of records the sweep
      // and the fresh read.
      expect(sweeps(finds).length).toBeGreaterThan(0);
      expect(sweeps(finds).length).toBeLessThanOrEqual((3 + 3) * pages);
      expect(finds.filter((f) => f.object === 'sys_record_share' && f.query.includes(RULE) && f.query.includes('"id"')).length)
        .toBeLessThanOrEqual((3 * pages + 1) * 2);
      expect(await markers(ql)).toHaveLength(1);
    });
  }, 120_000);

  it('skips the pass on the next boot: the recorded version matches, so a missing grant stays missing', async () => {
    // Drop one grant behind the backfill's back. There is no every-boot drift
    // reconcile any more, so a boot whose rule version is recorded does not
    // put it back — and issues no criteria sweep at all.
    const dropped = await withBackfilledBoot(file, {}, async ({ ql }) => {
      const victim = (await ruleGrants(ql)).find((g) => g.record_id === taskId(7, 0))!;
      await ql.delete('sys_record_share', { where: { id: victim.id }, multi: true, context: SYSTEM_CTX } as never);
      return victim.record_id;
    });
    await withBackfilledBoot(file, {}, async ({ ql, finds, sharing }) => {
      const report = await sharing!.declaredRuleBackfillSettled();
      expect(report).toMatchObject({ completed: [], current: [RULE] });
      expect(sweeps(finds)).toHaveLength(0);
      const grants = await ruleGrants(ql);
      expect(grants).toHaveLength(ORGANIZATIONS * 2 - 1);
      expect(grants.some((g) => g.record_id === dropped)).toBe(false);
    });
  }, 120_000);

});

describe('declared-rule backfill: one organization\'s failure stays in it', () => {
  it.each([
    ['one pass over every organization', undefined],
    ['a condition that names a day, so one pass per organization', 'record.assignee_id != null && record.title > "2000-01-01"'],
  ])('reconciles every other organization, records no version, and the next boot finishes the job: %s', async (_pass, condition) => {
    const ORGANIZATIONS = 12;
    const FAILING = 3;
    const file = await seed(ORGANIZATIONS);
    // A grant write that throws in one organization, an error the pass does
    // not absorb. The per-projection pass ended there, so every organization
    // after it in the walk went without its grants, on every boot.
    const failInOneOrganization: Plugin = {
      name: 'test.bootfill.fault', type: 'standard', version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<ObjectQL>('objectql').registerHook('beforeInsert', async (hook: any) => {
          if (hook?.input?.data?.record_id === taskId(FAILING, 0)) throw new Error('injected grant failure');
        }, { object: 'sys_record_share' });
      },
    } as Plugin;
    await withBackfilledBoot(file, { condition, extra: failInOneOrganization }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [], failed: [RULE] });
      const organizations = new Set((await ruleGrants(ql)).map((g) => g.organization_id));
      for (let i = 0; i < ORGANIZATIONS; i++) {
        if (i === FAILING) expect(organizations.has(orgId(i))).toBe(false);
        else expect(organizations.has(orgId(i)), orgId(i)).toBe(true);
      }
      expect(await markers(ql)).toEqual([]);
    });
    // The fault is gone: the unrecorded version runs again and completes.
    await withBackfilledBoot(file, { condition }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2);
      expect(await markers(ql)).toHaveLength(1);
    });
  }, 120_000);
});

describe('declared-rule backfill: the boot does not wait for it, and pending reads only narrow', () => {
  // Under `single` the rule is served deployment-wide: its pass is one whole pass, no halves.
  it.each(['isolated', 'single'] as const)('%s: serves before the pass has granted anything; the assignee lacks the grant until it lands, and no one gains a read', async (posture) => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    // Hold every grant write until the test releases it.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let held = false;
    const holdGrants: Plugin = {
      name: 'test.bootfill.hold', type: 'standard', version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<ObjectQL>('objectql').registerHook('beforeInsert', async () => {
          held = true;
          await gate;
        }, { object: 'sys_record_share' });
      },
    } as Plugin;
    const { kernel, ql, sharing } = await boot(file, { sharing: true, posture, extra: holdGrants });
    try {
      // `bootstrap()` resolved with the pass still holding its first grant.
      await expect.poll(() => held, { timeout: 10_000 }).toBe(true);
      const task = taskId(1, 0);
      const readAs = (user: string) =>
        ql.findOne(TASK, { where: { id: task }, context: as(user, orgId(1)) } as never) as Promise<Record<string, unknown> | null>;
      // Pending: the assignee is not granted yet — narrower than it will be.
      expect(await readAs(assigneeId(1))).toBeNull();
      // Never wider: the owner reads as always, and a member of another
      // organization's rule reads nothing.
      expect(await readAs(ownerId(1))).toMatchObject({ id: task });
      expect(await readAs(assigneeId(0))).toBeNull();
      release();
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(await readAs(assigneeId(1))).toMatchObject({ id: task, assignee_id: assigneeId(1) });
      expect(await readAs(assigneeId(0))).toBeNull();
    } finally {
      release();
      await shutdown(kernel);
    }
  }, 120_000);
});

const grantsOn = (grants: Grant[], record: string) => grants.filter((g) => g.record_id === record).map((g) => g.recipient_id).sort();

describe('declared-rule backfill: a read that fails revokes nothing', () => {
  it('keeps every existing grant and records no version when the criteria read throws', async () => {
    const ORGANIZATIONS = 4;
    const file = await seed(ORGANIZATIONS);
    await withBackfilledBoot(file, {}, async ({ ql }) => {
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2);
    });
    // A changed declaration, and every read of the rule's object through its
    // criteria fails: the pass must not read that as "matches nothing".
    const failCriteriaReads = (object: string, query: string) => {
      if (object === TASK && query.includes('assignee_id')) throw new Error('injected read failure');
    };
    await withBackfilledBoot(file, { accessLevel: 'read', onFind: failCriteriaReads }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [], failed: [RULE] });
      const grants = await ruleGrants(ql);
      expect(grants).toHaveLength(ORGANIZATIONS * 2);
      expect(new Set(grants.map((g) => g.access_level))).toEqual(new Set(['edit']));
      expect(await markers(ql)).toEqual([]);
    });
  }, 120_000);
});

describe('declared-rule backfill: writes made while it runs', () => {
  it('keeps a grant the write hooks made for a task assigned between its sweep and its grant read', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    const late = 'tsk_bootfill_00000_9';
    {
      const { kernel, ql } = await boot(file, { sharing: false });
      await ql.insert(TASK, { id: late, title: 'late', owner_id: ownerId(0), organization_id: orgId(0) },
        { context: { isSystem: true, tenantId: orgId(0) } } as never);
      await shutdown(kernel);
    }
    // Pause the pass at its first read of the rule's grants (the read that
    // follows a page's sweep), while the task is assigned.
    let paused = false;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    const onFind = async (object: string, query: string) => {
      if (paused || object !== 'sys_record_share' || !query.includes(RULE) || !query.includes('"record_id":{"$in"')) return;
      paused = true;
      await gate;
    };
    const { kernel, ql, sharing } = await boot(file, { sharing: true, onFind });
    try {
      await expect.poll(() => paused, { timeout: 10_000 }).toBe(true);
      await ql.update(TASK, { id: late, assignee_id: assigneeId(0) }, { context: { isSystem: true, tenantId: orgId(0) } } as never);
      expect(grantsOn(await ruleGrants(ql), late)).toEqual([assigneeId(0)]);
      resume();
      await sharing!.declaredRuleBackfillSettled();
      expect(grantsOn(await ruleGrants(ql), late)).toEqual([assigneeId(0)]);
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2 + 1);
    } finally {
      resume();
      await shutdown(kernel);
    }
  }, 120_000);

  it('leaves the former assignee no grant when a task is reassigned while the pass writes it', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    const task = taskId(1, 0);
    // Hold the pass's grant for the task's first assignee until the test has
    // reassigned the task.
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const holdOneGrant: Plugin = {
      name: 'test.bootfill.hold-one', type: 'standard', version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<ObjectQL>('objectql').registerHook('beforeInsert', async (hook: any) => {
          const data = hook?.input?.data;
          if (held || data?.record_id !== task || data?.recipient_id !== assigneeId(1)) return;
          held = true;
          await gate;
        }, { object: 'sys_record_share' });
      },
    } as Plugin;
    const { kernel, ql, sharing } = await boot(file, { sharing: true, extra: holdOneGrant });
    try {
      await expect.poll(() => held, { timeout: 10_000 }).toBe(true);
      await ql.update(TASK, { id: task, assignee_id: ownerId(1) }, { context: { isSystem: true, tenantId: orgId(1) } } as never);
      release();
      const report = await sharing!.declaredRuleBackfillSettled();
      expect(grantsOn(await ruleGrants(ql), task)).toEqual([ownerId(1)]);
      const readAs = (user: string) =>
        ql.findOne(TASK, { where: { id: task }, context: as(user, orgId(1)) } as never) as Promise<Record<string, unknown> | null>;
      expect(await readAs(assigneeId(1))).toBeNull();
      // The pass met a record that changed under it: settled, but its version
      // is not recorded, so the next boot runs it again.
      expect(report).toMatchObject({ completed: [], failed: [RULE] });
      expect(await markers(ql)).toEqual([]);
    } finally {
      release();
      await shutdown(kernel);
    }
  }, 120_000);
});

describe('declared-rule backfill: a changed version', () => {
  it('re-runs the pass when the declaration changes: a new version reconciles every grant and is recorded', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    let firstVersion = '';
    await withBackfilledBoot(file, {}, async ({ ql }) => {
      firstVersion = (await markers(ql))[0].version;
    });
    await withBackfilledBoot(file, { accessLevel: 'read' }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      const grants = await ruleGrants(ql);
      expect(grants).toHaveLength(ORGANIZATIONS * 2);
      expect(new Set(grants.map((g) => g.access_level))).toEqual(new Set(['read']));
      const recorded = await markers(ql);
      expect(recorded).toHaveLength(1);
      expect(recorded[0].version).not.toBe(firstVersion);
    });
  }, 120_000);

  it.each(['isolated', 'single'] as const)('%s: revokes what the new version no longer warrants before the server listens', async (posture) => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    await withBackfilledBoot(file, { posture }, async ({ ql }) => {
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([assigneeId(1)]);
    });
    // Narrower: task 1.0 no longer matches. The background half only touches
    // matched records, so the grant is gone by the time bootstrap() returns
    // only if the revoke ran before listening.
    const { kernel, ql, sharing } = await boot(file, {
      sharing: true, posture, condition: "record.assignee_id != null && record.title != 'task 1.0'",
    });
    try {
      const grants = await ruleGrants(ql);
      expect(grantsOn(grants, taskId(1, 0))).toEqual([]);
      expect(grantsOn(grants, taskId(1, 1))).toEqual([assigneeId(1)]);
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
    } finally {
      await shutdown(kernel);
    }
  }, 120_000);

  it('walks every rule\'s grants before the server listens when it cannot tell which rules hold any', async () => {
    const halves: string[] = [];
    const rules = (holding: () => Promise<ReadonlySet<string> | null>) => ({
      listDeclaredRules: async () => [{
        name: RULE, object: TASK, criteria: {}, recipientType: 'field', recipientId: 'assignee_id', accessLevel: 'read', active: true,
      } as unknown as DeclaredSharingRule],
      declaredRulesHoldingGrants: holding,
      declaredRuleRecipientChecks: async () => async () => 0,
      reconcileDeclaredRule: async (_name: string, { half }: { half?: string }) => {
        halves.push(String(half));
        return {
          ruleId: RULE, matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, changedDuringPass: 0,
        };
      },
    });
    const engine = {
      find: async () => [],
      insert: async () => ({}),
      update: async (_object: string, data: any, options?: any) => { assertEngineUpdateDispatch(data, options); return 0; },
      delete: async (_object: string, options?: any) => { assertEngineDeleteDispatch(options); return 0; },
    };
    const prepared = async (holding: () => Promise<ReadonlySet<string> | null>) => {
      halves.length = 0;
      const plan = await prepareDeclaredRuleBackfill({ engine, rules: rules(holding) });
      return { halves: [...halves], pending: plan.pending.map((p) => p.whole) };
    };
    expect(await prepared(async () => { throw new Error('statement timeout'); })).toEqual({ halves: ['revoke'], pending: [undefined] });
    expect(await prepared(async () => null)).toEqual({ halves: ['revoke'], pending: [undefined] });
    expect(await prepared(async () => new Set([RULE]))).toEqual({ halves: ['revoke'], pending: [undefined] });
    expect(await prepared(async () => new Set())).toEqual({ halves: [], pending: ['no-grants'] });
  });

  it('raises no level before the server listens: a wider version waits for the grant half', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    await withBackfilledBoot(file, { accessLevel: 'read' }, async () => undefined);
    // Pause the grant half at its first sweep (the revoke half reads no sweep).
    let paused = false;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    const onFind = async (object: string, query: string) => {
      if (paused || object !== TASK || !query.includes('assignee_id') || query.includes('$in')) return;
      paused = true;
      await gate;
    };
    const { kernel, ql, sharing } = await boot(file, { sharing: true, onFind });
    try {
      await expect.poll(() => paused, { timeout: 10_000 }).toBe(true);
      expect(new Set((await ruleGrants(ql)).map((g) => g.access_level))).toEqual(new Set(['read']));
      resume();
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(new Set((await ruleGrants(ql)).map((g) => g.access_level))).toEqual(new Set(['edit']));
    } finally {
      resume();
      await shutdown(kernel);
    }
  }, 120_000);

  it('removes the recorded version before a changed pass, so an interrupted one is run again after a rollback', async () => {
    const ORGANIZATIONS = 4;
    const file = await seed(ORGANIZATIONS);
    const narrow = "record.assignee_id != null && record.title != 'task 1.0' && record.title != 'task 2.0'";
    let narrowVersion = '';
    await withBackfilledBoot(file, { condition: narrow }, async ({ ql }) => {
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([]);
      narrowVersion = (await markers(ql))[0].version;
    });
    // Wider, and the pass fails in organization 2 after writing organization 1's grants.
    const failInOrganizationTwo: Plugin = {
      name: 'test.bootfill.fault-two', type: 'standard', version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<ObjectQL>('objectql').registerHook('beforeInsert', async (hook: any) => {
          if (hook?.input?.data?.record_id === taskId(2, 0)) throw new Error('injected grant failure');
        }, { object: 'sys_record_share' });
      },
    } as Plugin;
    await withBackfilledBoot(file, { extra: failInOrganizationTwo }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ failed: [RULE] });
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([assigneeId(1)]);
      expect(await markers(ql)).toEqual([]);
    });
    // Rolled back to the narrow declaration: not "current", so it runs.
    await withBackfilledBoot(file, { condition: narrow }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([]);
      expect((await markers(ql))[0].version).toBe(narrowVersion);
    });
  }, 120_000);
});

describe('declared-rule backfill: markers follow the declarations', () => {
  it('removes the marker of a rule no longer declared, so declaring it again runs its pass', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    await withBackfilledBoot(file, {}, async ({ ql }) => {
      expect(await markers(ql)).toHaveLength(1);
    });
    await withBackfilledBoot(file, { noRule: true }, async ({ ql }) => {
      expect(await markers(ql)).toEqual([]);
      expect(await ruleGrants(ql)).toEqual([]);
    });
    await withBackfilledBoot(file, {}, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2);
    });
  }, 120_000);

  it('reconciles the declared rule in an organization whose stored row of the same name is deleted', async () => {
    const ORGANIZATIONS = 3;
    const file = await seed(ORGANIZATIONS);
    const rowId = 'srule_bootfill_shadow';
    // A stored row holding the declared rule's name in organization 1, written
    // past the authoring guards, the shape a pre-retirement copy has.
    await withBackfilledBoot(file, {}, async ({ kernel }) => {
      const now = new Date().toISOString();
      await kernel.getService<SqlDriver>('driver.default').create('sys_sharing_rule', {
        id: rowId, organization_id: orgId(1), name: RULE, label: 'Shadow', object_name: TASK,
        criteria_json: '{}', recipient_type: 'field', recipient_id: 'assignee_id', access_level: 'read',
        active: false, created_at: now, updated_at: now,
      });
    });
    // A changed version, so the pass runs: organization 1 is answered by the row.
    await withBackfilledBoot(file, { accessLevel: 'read' }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([]);
      expect(grantsOn(await ruleGrants(ql), taskId(2, 0))).toEqual([assigneeId(2)]);
      await ql.delete('sys_sharing_rule', { where: { id: rowId }, multi: true, context: SYSTEM_CTX } as never);
      // Served there again, and reconciled there at once: no restart, and the
      // recorded version could not have asked for it.
      expect(grantsOn(await ruleGrants(ql), taskId(1, 0))).toEqual([assigneeId(1)]);
      expect(grantsOn(await ruleGrants(ql), taskId(1, 1))).toEqual([assigneeId(1)]);
    });
  }, 120_000);
});

describe('declared-rule backfill: the version', () => {
  const rule: DeclaredSharingRule = {
    name: RULE, label: 'Task assignee', description: null, object: TASK,
    criteria: { assignee_id: { $ne: null } }, recipientType: 'field', recipientId: 'assignee_id',
    accessLevel: 'edit', active: true,
  };
  it('hashes what decides the grants, as the projection serves it, and nothing else', () => {
    const version = declaredRuleVersion(rule);
    // The name keys the marker; a label decides no grant.
    expect(declaredRuleVersion({ ...rule, name: 'other_name', label: 'Relabelled' })).toBe(version);
    // A retired spelling of the same level is the same level.
    expect(declaredRuleVersion({ ...rule, accessLevel: 'full' as never })).toBe(version);
    expect(declaredRuleVersion({ ...rule, accessLevel: 'read' })).not.toBe(version);
    expect(declaredRuleVersion({ ...rule, active: false })).not.toBe(version);
    expect(declaredRuleVersion({ ...rule, recipientId: 'owner_id' })).not.toBe(version);
    expect(declaredRuleVersion({ ...rule, criteria: { assignee_id: null } })).not.toBe(version);
  });
});

describe('declared-rule backfill: a released stored row under a deployment-wide posture', () => {
  it('reconciles the one deployment-wide projection when a stored row of the declared name is deleted', async () => {
    const ORGANIZATIONS = 2;
    const file = await seed(ORGANIZATIONS);
    const rowId = 'srule_bootfill_single_shadow';
    await withBackfilledBoot(file, { posture: 'single' }, async ({ kernel, ql }) => {
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2);
      const now = new Date().toISOString();
      await kernel.getService<SqlDriver>('driver.default').create('sys_sharing_rule', {
        id: rowId, organization_id: orgId(1), name: RULE, label: 'Shadow', object_name: TASK,
        criteria_json: '{}', recipient_type: 'field', recipient_id: 'assignee_id', access_level: 'read',
        active: false, created_at: now, updated_at: now,
      });
    });
    // A changed version, served nowhere while the row holds the name.
    await withBackfilledBoot(file, { posture: 'single', accessLevel: 'read' }, async ({ ql }) => {
      await ql.delete('sys_sharing_rule', { where: { id: rowId }, multi: true, context: SYSTEM_CTX } as never);
      // Served again, deployment-wide: every existing record is reconciled at once.
      const grants = await ruleGrants(ql);
      for (let i = 0; i < ORGANIZATIONS; i++) {
        for (let k = 0; k < 2; k++) {
          expect(grants.filter((g) => g.record_id === taskId(i, k)).map((g) => [g.recipient_id, g.access_level]))
            .toEqual([[assigneeId(i), 'read']]);
        }
      }
    });
  }, 120_000);
});
