// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule's grant ends when its holder stops being a recipient of the
 * rule, whatever moved the holding, under each tenancy posture; a share a
 * person gave never ends with it.
 *
 * Driven on a real stack: `ObjectKernel` with `ObjectQLPlugin` and
 * `SharingServicePlugin` over a better-sqlite3 FILE, so a second boot on the
 * same file is a restart. Three rules share the same records: one a package
 * declares and one an organization stored, both naming the position, and one
 * stored rule naming a queue the position is a member of.
 */

import { describe, it, expect, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { SharingServicePlugin } from './sharing-plugin.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { ruleRegrantQueue } from './rule-hooks.js';

const DEAL = 'qa_ends_deal';
/** A name `sys_member.role` can hold, so the role and an assignment can both give the position. */
const POSITION = 'admin';
const DECLARED = 'qa_ends_declared';
const STORED = 'srule_ends_stored';
const QUEUED = 'srule_ends_queue';
const UNIT = 'srule_ends_unit';
const ALL_RULES = [DECLARED, QUEUED, STORED].sort();
const ORG = 'org_ends';
const SYSTEM = { isSystem: true, tenantId: ORG } as const;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const newFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'os-rule-ends-'));
  dirs.push(dir);
  return join(dir, 'boot.db');
};

type Posture = 'single' | 'group' | 'isolated';

async function boot(file: string, posture: Posture) {
  let driver!: SqlDriver;
  const reads: string[] = [];
  /** Answers true for a driver read this test wants to fail. */
  const faults: { read?: (object: string, query: string) => boolean } = {};
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.ends.driver', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) {
      driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
      const find = driver.find.bind(driver);
      driver.find = (async (object: string, query: unknown, options?: unknown) => {
        const text = JSON.stringify(query);
        reads.push(`${object} ${text}`);
        if (faults.read?.(object, text)) throw new Error(`${object} is unreadable in this test`);
        return find(object, query as never, options as never);
      }) as typeof driver.find;
      ctx.registerService('driver.default', driver);
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.ends.package', type: 'standard', version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.registerService('tenancy', { posture });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => posture);
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.rule-recipient-ends', namespace: 'qa_ends', version: '1.0.0', type: 'plugin',
        name: 'Rule recipient ends',
        objects: [SysUser, SysMember, SysOrganization, SysMetadataActivation, {
          name: 'sys_user_position', label: 'User Position', isSystem: true,
          fields: {
            user_id: { type: 'text', label: 'User' },
            position: { type: 'text', label: 'Position' },
            organization_id: { type: 'text', label: 'Organization' },
            valid_from: { type: 'datetime', label: 'Valid From' },
            valid_until: { type: 'datetime', label: 'Valid Until' },
          },
        }, {
          name: DEAL, label: 'Deal', sharingModel: 'private',
          fields: {
            title: { type: 'text', label: 'Title' },
            region: { type: 'text', label: 'Region' },
            owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
            organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
          },
        }],
        sharingRules: [{
          name: DECLARED, label: 'EU deals', object: DEAL, type: 'criteria',
          condition: "record.region == 'eu'",
          sharedWith: { type: 'position', value: POSITION },
          accessLevel: 'edit',
        }],
      });
    },
  } as Plugin);
  const sharing = new SharingServicePlugin({ registerShareLinkRoutes: false });
  await kernel.use(sharing);
  await kernel.bootstrap();
  await sharing.declaredRuleBackfillSettled();
  const ql = kernel.getService<ObjectQL>('objectql');

  const insert = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
  /** The rules whose grants `userId` holds, one entry per grant, sorted. */
  const heldBy = async (userId: string): Promise<string[]> => {
    const rows = (await ql.find('sys_record_share', {
      where: { source: 'rule', recipient_id: userId }, limit: 1000, context: { isSystem: true },
    } as never)) as Array<{ source_id: string }>;
    return rows.map((r) => r.source_id).sort();
  };
  const manualHeldBy = async (userId: string): Promise<number> =>
    ((await ql.find('sys_record_share', {
      where: { source: 'manual', recipient_id: userId }, limit: 1000, context: { isSystem: true },
    } as never)) as unknown[]).length;
  const flip = async (active: boolean) => {
    const [row] = (await ql.find('sys_metadata_activation', {
      where: { metadata_type: 'position', name: POSITION }, limit: 1, context: { isSystem: true },
    } as never)) as Array<{ id: string }>;
    if (row) await ql.update('sys_metadata_activation', { id: row.id, active }, { context: { isSystem: true } } as never);
    else await ql.insert('sys_metadata_activation', { metadata_type: 'position', name: POSITION, active }, { context: { isSystem: true } } as never);
  };
  const shutdown = async () => {
    await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  };
  return { kernel, ql, driver, reads, faults, insert, heldBy, manualHeldBy, flip, shutdown };
}

/** One deal, the two stored rules, the queue, a holder by role, a holder by assignment, and a share given by hand. */
async function seeded(posture: Posture) {
  const file = newFile();
  const t = await boot(file, posture);
  await t.ql.insert('sys_organization', { id: ORG, name: ORG, slug: 'org-ends' }, { context: { isSystem: true } } as never);
  for (const user of ['u_owner', 'u_role', 'u_assigned', 'u_plain']) {
    await t.ql.insert('sys_user', { id: user, name: user, email: `${user}@ends.test`, email_verified: true }, { context: { isSystem: true } } as never);
  }
  await t.insert('sys_member', { id: 'm_role', user_id: 'u_role', role: POSITION, organization_id: ORG });
  await t.insert('sys_member', { id: 'm_assigned', user_id: 'u_assigned', role: 'member', organization_id: ORG });
  await t.insert('sys_user_position', { id: 'up_assigned', user_id: 'u_assigned', position: POSITION, organization_id: ORG });
  await t.insert('sys_queue', { name: 'eu_desk', label: 'EU desk', organization_id: ORG });
  await t.insert('sys_queue_member', { queue: 'eu_desk', recipient_type: 'position', recipient_id: POSITION, organization_id: ORG });
  for (const [id, recipient_type, recipient_id] of [[STORED, 'position', POSITION], [QUEUED, 'queue', 'eu_desk']]) {
    await t.insert('sys_sharing_rule', {
      id, name: id, label: id, object_name: DEAL, criteria_json: JSON.stringify({ region: 'eu' }),
      recipient_type, recipient_id, access_level: 'read', active: true, organization_id: ORG,
    });
  }
  // The holders come first, so the record's own insert writes every grant.
  await t.insert(DEAL, { id: 'deal_1', title: 'one', region: 'eu', owner_id: 'u_owner', organization_id: ORG });
  await t.kernel.getService<{ grant(i: unknown, c: unknown): Promise<unknown> }>('sharing').grant(
    { object: DEAL, recordId: 'deal_1', recipientType: 'user', recipientId: 'u_role', accessLevel: 'read', source: 'manual' },
    SYSTEM,
  );
  expect(await t.heldBy('u_role')).toEqual(ALL_RULES);
  expect(await t.heldBy('u_assigned')).toEqual(ALL_RULES);
  expect(await t.manualHeldBy('u_role')).toBe(1);
  return { file, ...t };
}

describe.each<Posture>(['single', 'group', 'isolated'])('a rule\'s grant ends with the holding (%s)', (posture) => {
  it('when the membership role changes, for that member only', async () => {
    const t = await seeded(posture);
    try {
      await t.ql.update('sys_member', { id: 'm_role', role: 'member' }, { context: SYSTEM } as never);
      expect(await t.heldBy('u_role')).toEqual([]);
      expect(await t.manualHeldBy('u_role')).toBe(1);
      expect(await t.heldBy('u_assigned')).toEqual(ALL_RULES);
    } finally {
      await t.shutdown();
    }
  }, 60_000);

  it('when the position is switched off, for every holder, and returns when it is switched on', async () => {
    const t = await seeded(posture);
    try {
      await t.flip(false);
      expect(await t.heldBy('u_role')).toEqual([]);
      expect(await t.heldBy('u_assigned')).toEqual([]);
      expect(await t.manualHeldBy('u_role')).toBe(1);

      await t.flip(true);
      await ruleRegrantQueue.whenIdle();
      expect(await t.heldBy('u_role')).toEqual(ALL_RULES);
      expect(await t.heldBy('u_assigned')).toEqual(ALL_RULES);
    } finally {
      await t.shutdown();
    }
  }, 60_000);

  it('when a system write moves a business-unit member row to another organization, and returns when it is moved back', async () => {
    const t = await seeded(posture);
    try {
      await t.ql.insert('sys_organization', { id: 'org_other', name: 'org_other', slug: 'org-other' }, { context: { isSystem: true } } as never);
      await t.insert('sys_business_unit', { id: 'bu_ends', name: 'bu_ends', active: true, organization_id: ORG });
      await t.insert('sys_business_unit_member', { id: 'bum_ends', business_unit_id: 'bu_ends', user_id: 'u_plain', organization_id: ORG });
      await t.insert('sys_sharing_rule', {
        id: UNIT, name: UNIT, label: UNIT, object_name: DEAL, criteria_json: JSON.stringify({ region: 'eu' }),
        recipient_type: 'business_unit', recipient_id: 'bu_ends', access_level: 'read', active: true, organization_id: ORG,
      });
      await ruleRegrantQueue.whenIdle();
      expect(await t.heldBy('u_plain')).toEqual([UNIT]);

      // The patch carries the organization column and nothing else.
      const move = (organization_id: string) =>
        t.ql.update('sys_business_unit_member', { id: 'bum_ends', organization_id }, { context: { isSystem: true } } as never);
      await move('org_other');
      expect(await t.heldBy('u_plain')).toEqual([]);
      expect(await t.heldBy('u_role')).toEqual(ALL_RULES);
      expect(await t.manualHeldBy('u_role')).toBe(1);

      await move(ORG);
      await ruleRegrantQueue.whenIdle();
      expect(await t.heldBy('u_plain')).toEqual([UNIT]);
    } finally {
      await t.shutdown();
    }
  }, 60_000);

  it('is checked at each boot, without reading the declared rule\'s records', async () => {
    const seededBoot = await seeded(posture);
    await seededBoot.shutdown();
    // This boot records the declared rule's version, so the next one has only its recipients to check.
    const first = await boot(seededBoot.file, posture);
    // Written beneath the engine, so the boot is what answers.
    await first.driver.update('sys_member', 'm_role', { role: 'member' } as never);
    await first.driver.delete('sys_user_position', 'up_assigned');
    await first.insert('sys_user_position', { id: 'up_plain', user_id: 'u_plain', position: POSITION, organization_id: ORG });
    // The stored rules' own boot reconcile reads the object: leave the declared one alone.
    for (const id of [STORED, QUEUED]) await first.driver.delete('sys_sharing_rule', id);
    expect(await first.heldBy('u_role')).toContain(DECLARED);
    expect(await first.heldBy('u_assigned')).toContain(DECLARED);
    await first.shutdown();

    const second = await boot(seededBoot.file, posture);
    try {
      expect(await second.heldBy('u_role')).toEqual([]);
      expect(await second.heldBy('u_assigned')).toEqual([]);
      expect(await second.heldBy('u_plain')).toEqual([DECLARED]);
      expect(await second.manualHeldBy('u_role')).toBe(1);
      // The rule's criteria names `region`; the boot's other passes look records up by id.
      expect(second.reads.filter((read) => read.startsWith(`${DEAL} `) && read.includes('region'))).toEqual([]);
    } finally {
      await second.shutdown();
    }
  }, 60_000);
});

describe('a position switch whose withdrawal fails', () => {
  it('fails, after attempting every rule', async () => {
    const t = await seeded('isolated');
    const real = SharingRuleService.prototype.revokeRuleGrantsForRetiredRecipients;
    const spy = vi.spyOn(SharingRuleService.prototype, 'revokeRuleGrantsForRetiredRecipients')
      .mockImplementation(async function (this: SharingRuleService, rule) {
        if (rule.id === DECLARED) throw new Error('withdrawal refused by the test');
        return real.call(this, rule);
      });
    try {
      await expect(t.flip(false)).rejects.toThrow(/withdrawal refused by the test/);
      expect(spy.mock.calls.map(([rule]) => rule.id).sort()).toEqual(ALL_RULES);
    } finally {
      spy.mockRestore();
      await t.shutdown();
    }
  }, 60_000);
});

describe('a position switch that cannot read what it needs', () => {
  /** The position switched on by a ledger row, so the switch under test is an update by id. */
  const switchable = async () => {
    const t = await seeded('isolated');
    await t.flip(true);
    await ruleRegrantQueue.whenIdle();
    const [row] = (await t.ql.find('sys_metadata_activation', {
      where: { metadata_type: 'position', name: POSITION }, limit: 1, context: { isSystem: true },
    } as never)) as Array<{ id: string }>;
    const update = (patch: Record<string, unknown>) =>
      t.ql.update('sys_metadata_activation', { id: row.id, ...patch }, { context: { isSystem: true } } as never);
    return { ...t, update };
  };

  it('withdraws from every active queue rule when the queues naming the position could not be read', async () => {
    const t = await switchable();
    try {
      let failed = 0;
      t.faults.read = (object) => object === 'sys_queue_member' && failed++ === 0;
      await t.update({ active: false });
      expect(failed).toBeGreaterThan(1);
      expect(await t.heldBy('u_role')).toEqual([]);
      expect(await t.heldBy('u_assigned')).toEqual([]);
      expect(await t.manualHeldBy('u_role')).toBe(1);
    } finally {
      t.faults.read = undefined;
      await t.shutdown();
    }
  }, 60_000);

  it.each([
    ['the queue members', (object: string) => object === 'sys_queue_member', /sys_queue_member/, [QUEUED]],
    ['the activation ledger', (object: string, query: string) => object === 'sys_metadata_activation' && query.includes('metadata_type'), /sys_metadata_activation/, ALL_RULES],
  ] as const)('fails while %s stay unreadable, and a repeated switch converges', async (_what, unreadable, message, refusing) => {
    const t = await switchable();
    const spy = vi.spyOn(SharingRuleService.prototype, 'revokeRuleGrantsForRetiredRecipients');
    try {
      t.faults.read = unreadable;
      await expect(t.update({ active: false })).rejects.toThrow(message);
      const settled = await Promise.allSettled(spy.mock.results.map((result) => result.value));
      expect(spy.mock.calls.map(([rule]) => rule.id).sort()).toEqual(ALL_RULES);
      expect(spy.mock.calls.filter((_, i) => settled[i].status === 'rejected').map(([rule]) => rule.id).sort()).toEqual(refusing);
      t.faults.read = undefined;
      await t.update({ active: false });
      expect(await t.heldBy('u_role')).toEqual([]);
      expect(await t.heldBy('u_assigned')).toEqual([]);
    } finally {
      spy.mockRestore();
      t.faults.read = undefined;
      await t.shutdown();
    }
  }, 60_000);

  it('is not read into a ledger update that leaves `active` alone', async () => {
    const t = await switchable();
    const spy = vi.spyOn(SharingRuleService.prototype, 'revokeRuleGrantsForRetiredRecipients');
    try {
      await t.update({ package_id: 'test.rule-recipient-ends' });
      expect(spy).not.toHaveBeenCalled();
      await t.update({ active: false });
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      await t.shutdown();
    }
  }, 60_000);
});
