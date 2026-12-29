// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A record restored from the recycle bin gets its sharing-rule grants back
 * when the restore returns, with no further edit.
 *
 * ## The defect this pins
 *
 * The rule hooks (`bindRuleHooks`) re-evaluate a record's rules on insert and
 * update. A restore runs neither: it writes the entry's rows back through the
 * driver and runs no hook (a restore is never a create, ADR-0148 D2). The
 * delete had already removed the record's grants (`record-share-cascade.ts`),
 * so the restored record came back with none of the grants its rules imply,
 * and the rule's recipient could not read it until somebody edited it.
 *
 * Real stack, one boot: an `ObjectKernel` with `ObjectQLPlugin` over
 * better-sqlite3, the platform recycle-bin object, and `SharingServicePlugin`,
 * under the `isolated` posture. The acceptance ends at a read as the
 * recipient, not only at a `sys_record_share` row.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { SharingServicePlugin } from './sharing-plugin.js';

const TASK = 'qa_restore_task';
/** Objects with no rule when the server starts. */
const NOTES = ['qa_restore_note', 'qa_restore_memo'] as const;
const ORG = 'org_restore_a';
const CREATOR = 'usr_restore_creator';
const WATCHER = 'usr_restore_watcher';
const RULE = 'qa_restore_shared_to_watcher';

const SYSTEM = { isSystem: true } as const;
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] });

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function isolatedPosturePlugin(): Plugin {
  return {
    name: 'test.restore.posture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.registerService('tenancy', { posture: 'isolated' });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => 'isolated');
    },
  };
}

/** The identity objects, the recycle bin, and a private task object. */
function packagePlugin(): Plugin {
  return {
    name: 'test.restore.package',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.rule-restore-recompute',
        namespace: 'qa_restore',
        version: '1.0.0',
        type: 'plugin',
        name: 'Rule grants after a recycle-bin restore',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          SysRecycleBin,
          ...[TASK, ...NOTES].map((name) => ({
            name,
            label: 'Task',
            sharingModel: 'private',
            fields: {
              title: { type: 'text', label: 'Title' },
              owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
              organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
            },
          })),
        ],
      });
    },
  };
}

type Grant = { record_id: string; recipient_id: string; access_level: string; source: string; source_id: string };

describe('a record restored from the recycle bin gets its sharing-rule grants back when the restore returns', () => {
  let kernel: ObjectKernel | undefined;
  let ql: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(isolatedPosturePlugin());
    await kernel.use(packagePlugin());
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    for (const userId of [CREATOR, WATCHER]) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@restore.test`, email_verified: true }, { context: SYSTEM } as never);
    }
    await ql.insert('sys_organization', { id: ORG, name: ORG, slug: 'org-restore-a' }, { context: SYSTEM } as never);
    await ql.insert('sys_sharing_rule', {
      name: RULE,
      label: 'Shared tasks to the watcher',
      object_name: TASK,
      criteria_json: JSON.stringify({ title: 'shared' }),
      recipient_type: 'user',
      recipient_id: WATCHER,
      access_level: 'read',
      active: true,
      organization_id: ORG,
    }, { context: { isSystem: true, tenantId: ORG } } as never);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const grantsOn = async (recordId: string, object = TASK): Promise<Grant[]> =>
    (await ql.find('sys_record_share', { where: { object_name: object, record_id: recordId }, context: SYSTEM } as never)) as Grant[];
  const readAs = async (userId: string, id: string) =>
    (await ql.findOne(TASK, { where: { id }, context: as(userId) } as never)) as Record<string, unknown> | null;
  const entryOf = async (recordId: string): Promise<string> => {
    const entries = (await ql.find('sys_recycle_bin', { where: { record_id: recordId }, context: SYSTEM } as never)) as Array<{ id: string }>;
    expect(entries).toHaveLength(1);
    return String(entries[0].id);
  };

  /** Create, delete into the bin, and restore: answers the record's grants right after the restore returns. */
  const roundTrip = async (id: string, title: string) => {
    await ql.insert(TASK, { id, title }, { context: as(CREATOR) } as never);
    const before = await grantsOn(id);
    await ql.delete(TASK, { where: { id }, context: SYSTEM } as never);
    // The delete takes the record's grants with it (`record-share-cascade.ts`).
    expect(await grantsOn(id)).toEqual([]);
    const restored = await ql.restore(await entryOf(id), { context: SYSTEM } as never);
    expect(restored).toMatchObject({ recordId: id, rows: [{ object: TASK, id }] });
    return { before, after: await grantsOn(id) };
  };

  it('re-grants the rule share of a restored record that still matches the rule, with no edit', async () => {
    const { before, after } = await roundTrip('task_restore_match', 'shared');
    // Control that the rule is live at all: the insert granted.
    expect(before).toEqual([
      expect.objectContaining({ recipient_id: WATCHER, access_level: 'read', source: 'rule' }),
    ]);
    expect(after).toEqual([
      expect.objectContaining({ recipient_id: WATCHER, access_level: 'read', source: 'rule' }),
    ]);
    expect(await readAs(WATCHER, 'task_restore_match')).toMatchObject({ id: 'task_restore_match' });
  });

  it('grants nothing on a restored record the rule does not match', async () => {
    const { before, after } = await roundTrip('task_restore_other', 'private');
    expect(before).toEqual([]);
    expect(after).toEqual([]);
    expect(await readAs(WATCHER, 'task_restore_other')).toBeNull();
  });

  it.each([['alone', false, NOTES[0]], ['in a transaction', true, NOTES[1]]] as const)(
    'a sharing rule another server stored takes effect for a record that is restored · %s',
    async (_, open, NOTE) => {
      const id = `one_of_${NOTE}`;
      await ql.insert(NOTE, { id, title: 'shared' }, { context: as(CREATOR) } as never);
      await ql.delete(NOTE, { where: { id }, context: SYSTEM } as never);
      const driver = kernel!.getService<SqlDriver>('driver.default');
      await driver.create('sys_sharing_rule', {
        id: `rule_${NOTE}`, name: `shared_${NOTE}`, label: 'Notes', object_name: NOTE, criteria_json: JSON.stringify({ title: 'shared' }),
        recipient_type: 'user', recipient_id: WATCHER, access_level: 'read', active: true, organization_id: ORG,
      } as never);
      // Nothing here has heard of the rule.
      const hooks = ql as unknown as { hooks: Map<string, Array<Record<string, unknown>>> };
      expect(hooks.hooks.get('afterInsert')!.some((hook) => hook.object === NOTE && hook.packageId === 'plugin-sharing:rules')).toBe(false);
      const entry = await entryOf(id);
      const restore = () => ql.restore(entry, { context: SYSTEM } as never);
      if (open) await ql.transaction(restore, SYSTEM as never);
      else await restore();
      expect(await grantsOn(id, NOTE)).toEqual([expect.objectContaining({ recipient_id: WATCHER, access_level: 'read', source: 'rule' })]);
      expect(await ql.findOne(NOTE, { where: { id }, context: as(WATCHER) } as never)).toMatchObject({ id });
    },
  );
});
