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
 * What is pinned: the backfill runs after `kernel:listening` and the boot does
 * not wait for it; it runs once per declared-rule version (a recorded version
 * skips it, a changed declaration re-runs it); it reconciles across every
 * organization in pages of rows, never in queries per organization; one
 * organization's failure stays in that organization and leaves the version
 * unrecorded; and while it is pending a read is narrower, never wider.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SharingServicePlugin } from './sharing-plugin.js';
import { DECLARED_RULE_RECONCILE_PAGE } from './declared-rule-reconcile.js';
import { DECLARED_RULE_BACKFILL_OBJECT } from './declared-rule-backfill.js';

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
        finds.push({ object, query: JSON.stringify(query) });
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
      ctx.registerService('tenancy', { posture: 'isolated' });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => 'isolated');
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
        sharingRules: [{
          name: RULE, label: 'Task assignee', object: TASK, type: 'criteria',
          condition: 'record.assignee_id != null',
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
  let firstVersion: string;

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
      // Counted, not timed: the criteria sweep and the grant read each grow
      // with pages of rows, and neither with the number of organizations.
      expect(sweeps(finds).length).toBeGreaterThan(0);
      expect(sweeps(finds).length).toBeLessThanOrEqual(pages);
      expect(finds.filter((f) => f.object === 'sys_record_share' && f.query.includes(RULE) && f.query.includes('"id"')).length)
        .toBeLessThanOrEqual(pages + 1);
      const recorded = await markers(ql);
      expect(recorded).toHaveLength(1);
      firstVersion = recorded[0].version;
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

  it('re-runs the pass when the declaration changes: a new version reconciles every grant and is recorded', async () => {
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
});

describe('declared-rule backfill: one organization\'s failure stays in it', () => {
  it('reconciles every other organization, records no version, and the next boot finishes the job', async () => {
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
    await withBackfilledBoot(file, { extra: failInOneOrganization }, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [], failed: [RULE] });
      const organizations = new Set((await ruleGrants(ql)).map((g) => g.organization_id));
      for (let i = 0; i < ORGANIZATIONS; i++) {
        if (i === FAILING) expect(organizations.has(orgId(i))).toBe(false);
        else expect(organizations.has(orgId(i)), orgId(i)).toBe(true);
      }
      expect(await markers(ql)).toEqual([]);
    });
    // The fault is gone: the unrecorded version runs again and completes.
    await withBackfilledBoot(file, {}, async ({ ql, sharing }) => {
      expect(await sharing!.declaredRuleBackfillSettled()).toMatchObject({ completed: [RULE] });
      expect(await ruleGrants(ql)).toHaveLength(ORGANIZATIONS * 2);
      expect(await markers(ql)).toHaveLength(1);
    });
  }, 120_000);
});

describe('declared-rule backfill: the boot does not wait for it, and pending reads only narrow', () => {
  it('serves before the pass has granted anything; the assignee lacks the grant until it lands, and no one gains a read', async () => {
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
    const { kernel, ql, sharing } = await boot(file, { sharing: true, extra: holdGrants });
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
