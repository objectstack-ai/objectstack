// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The boot's recipient check of a declared rule served in many organizations:
 * for every recipient kind it leaves exactly the holders the per-organization
 * expansion reaches, and for the kinds whose membership rows carry the
 * organization its reads do not grow with organizations.
 *
 * Driver-backed (better-sqlite3) with the shipped membership objects; the
 * oracle is `expandRecipient`, the expansion every other pass evaluates a rule
 * with.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL, assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  SysBusinessUnit, SysBusinessUnitMember, SysMember, SysOrganization, SysTeam, SysTeamMember, SysUser,
} from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import type { SharingRuleRecipientType, SharingRuleRow } from '@objectstack/spec/contracts';
import { SysQueue, SysQueueMember, SysRecordShare, SysSharingRule } from './objects/index.js';
import { OwnershipQueueService } from './ownership-queue-service.js';
import { SharingService } from './sharing-service.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { declaredRuleVersion, prepareDeclaredRuleBackfill } from './declared-rule-backfill.js';
import { REACH_PAGE, readRulesHoldingGrants, withdrawRetiredRecipientsOfDeclaredRule, type DeclaredRuleRecipientCheckPort } from './declared-rule-recipient-check.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as never;
const RULE = 'qa_reach_rule';
const POSITION = 'admin';
const org = (i: number) => `org_reach_${String(i).padStart(3, '0')}`;
const user = (i: number, who: string) => `usr_${String(i).padStart(3, '0')}_${who}`;
/** Per organization: holds by assignment, by membership role, by a window that closed, by a longer tier, elsewhere, not at all. */
const WHO = ['assigned', 'role', 'expired', 'tier', 'elsewhere', 'nobody'];

const engines: ObjectQL[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.destroy?.();
});

async function rig(organizations: number, recipientType: SharingRuleRecipientType, recipientId: string) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  const engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.declared-rule-recipient-check', name: 'declared rule recipient check', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysOrganization, SysUser, SysMember, SysTeam, SysTeamMember, SysBusinessUnit, SysBusinessUnitMember,
      SysMetadataActivation, SysRecordShare, SysSharingRule, SysQueue, SysQueueMember,
      {
        name: 'sys_user_position', label: 'User Position', isSystem: true,
        fields: {
          user_id: { type: 'text', label: 'User' }, position: { type: 'text', label: 'Position' },
          organization_id: { type: 'text', label: 'Organization' },
          valid_from: { type: 'datetime', label: 'Valid From' }, valid_until: { type: 'datetime', label: 'Valid Until' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  engines.push(engine);

  const rows: Record<string, Array<Record<string, unknown>>> = {
    sys_user_position: [], sys_member: [], sys_team_member: [], sys_record_share: [], sys_queue: [], sys_queue_member: [],
    sys_business_unit_member: [],
    // One unit with a child, both of the first organization, and one of an organization the rule is not served in.
    sys_business_unit: [
      { id: 'bu_root', name: 'bu_root', active: true, organization_id: org(0) },
      { id: 'bu_child', name: 'bu_child', active: true, parent_business_unit_id: 'bu_root', organization_id: org(0) },
      { id: 'bu_absent', name: 'bu_absent', active: true, organization_id: 'org_absent' },
    ],
  };
  for (let i = 0; i < organizations; i++) {
    const organization_id = org(i);
    const member = (who: string, role: string) =>
      rows.sys_member.push({ id: `mem_${i}_${who}`, user_id: user(i, who), role, organization_id });
    rows.sys_user_position.push(
      { id: `up_${i}_a`, user_id: user(i, 'assigned'), position: POSITION, organization_id },
      { id: `up_${i}_x`, user_id: user(i, 'expired'), position: POSITION, organization_id, valid_until: '2020-01-01T00:00:00.000Z' },
      { id: `up_${i}_e`, user_id: user(i, 'elsewhere'), position: POSITION, organization_id: org(i + 1) },
    );
    member('role', i % 2 ? POSITION : `member,${POSITION}`);
    member('tier', 'delegated_admin');
    // The team holds the first two people of every even organization.
    if (i % 2 === 0) for (const who of ['assigned', 'role']) rows.sys_team_member.push({ id: `tm_${i}_${who}`, team_id: 'team_reach', user_id: user(i, who) });
    for (const [unit, who] of [['bu_root', 'assigned'], ['bu_child', 'role'], ['bu_absent', 'nobody']]) {
      rows.sys_business_unit_member.push({ id: `bum_${i}_${who}`, business_unit_id: unit, user_id: user(i, who), organization_id });
    }
    rows.sys_queue.push({ id: `q_${i}`, name: 'reach_desk', label: 'Desk', organization_id });
    rows.sys_queue_member.push({ id: `qm_${i}`, queue: 'reach_desk', recipient_type: 'user', recipient_id: user(i, WHO[i % 3]), organization_id });
    for (const who of WHO) {
      for (const source of ['rule', 'manual']) {
        rows.sys_record_share.push({
          id: `s_${source}_${i}_${who}`, object_name: 'qa_reach_deal', record_id: `deal_${i}`, recipient_type: 'user', recipient_id: user(i, who),
          access_level: 'read', source, source_id: source === 'rule' ? RULE : null, organization_id,
        });
      }
    }
  }
  // The first organization's people, holding in the second as well: a unit reaches them in its own only.
  for (const who of WHO) {
    for (const source of ['rule', 'manual']) {
      rows.sys_record_share.push({
        id: `s_${source}_other_${who}`, object_name: 'qa_reach_deal', record_id: 'deal_1', recipient_type: 'user', recipient_id: user(0, who),
        access_level: 'read', source, source_id: source === 'rule' ? RULE : null, organization_id: org(1),
      });
    }
  }
  for (const [object, all] of Object.entries(rows)) {
    for (let i = 0; i < all.length; i += 100) await driver.bulkCreate(object, all.slice(i, i + 100) as never);
  }

  const queues = new OwnershipQueueService({ engine: () => engine as never });
  const service = new SharingRuleService({
    engine: engine as never,
    sharing: new SharingService({ engine: engine as never }),
    ownershipQueues: () => queues,
    declaredRules: {
      list: () => [{
        name: RULE, label: RULE, description: null, object: 'qa_reach_deal', criteria: {}, recipientType, recipientId, accessLevel: 'read', active: true,
      }],
    },
  } as never);
  service.setDeclaredRuleScopes(Array.from({ length: organizations }, (_, i) => org(i)));

  /** The holders that keep a grant of `source`, as `organization/user`. */
  const held = async (source: 'rule' | 'manual') =>
    ((await engine.find('sys_record_share', { where: { source }, limit: 100_000, context: SYSTEM } as never)) as Array<Record<string, unknown>>)
      .map((r) => `${r.organization_id}/${r.recipient_id}`).sort();
  /** Who the per-organization expansion reaches among the holders. */
  const reachedOneByOne = async () => {
    const holders = await held('rule');
    const out: string[] = [];
    for (const projection of (await service.listRules({}, SYSTEM)) as SharingRuleRow[]) {
      const users = await (service as unknown as { expandRecipient(r: SharingRuleRow): Promise<string[]> }).expandRecipient(projection);
      out.push(...holders.filter((h) => users.some((id) => h === `${projection.organization_id}/${id}`)));
    }
    return out.sort();
  };
  let reads = 0;
  let deletes = 0;
  const find = driver.find.bind(driver);
  driver.find = (async (...args: Parameters<typeof find>) => { reads += 1; return find(...args); }) as typeof driver.find;
  const deleteMany = driver.deleteMany.bind(driver);
  driver.deleteMany = (async (...args: Parameters<typeof deleteMany>) => { deletes += 1; return deleteMany(...args); }) as typeof driver.deleteMany;
  const check = async () => {
    reads = 0;
    deletes = 0;
    const retired = await service.withdrawDeclaredRuleGrantsFromRetiredRecipients(RULE);
    return { retired, reads, deletes };
  };
  return { engine, driver, held, reachedOneByOne, check };
}

const KINDS = [
  ['position', POSITION, 'across'],
  ['team', 'team_reach', 'across'],
  ['business_unit', 'bu_root', 'across'],
  ['unit_and_subordinates', 'bu_root', 'across'],
  ['business_unit', 'bu_absent', 'across'],
  ['queue', 'reach_desk', 'per organization'],
] as const;

describe('the recipient check of a rule served in many organizations', () => {
  it.each(KINDS)('%s %s: leaves exactly the holders the expansion reaches, and every share given by hand', async (type, id) => {
    const t = await rig(6, type, id);
    const reached = await t.reachedOneByOne();
    const before = await t.held('rule');
    if (id !== 'bu_absent') expect(reached.length).toBeGreaterThan(0);
    expect(reached.length).toBeLessThan(before.length);

    const { retired } = await t.check();
    expect(await t.held('rule')).toEqual(reached);
    expect(retired).toBe(before.length - reached.length);
    expect(await t.held('manual')).toEqual(before);
  }, 30_000);

  it.each(KINDS)('%s %s: its reads are counted %s', async (type, id, growth) => {
    const [few, many] = [await rig(4, type, id), await rig(40, type, id)];
    const [a, b] = [await few.check(), await many.check()];
    // A withdrawal reads the ids it takes, once per 200 holders: those reads follow the deletes, not the organizations.
    if (growth === 'across') expect(b.reads - b.deletes).toBe(a.reads - a.deletes);
    else expect(b.reads - b.deletes).toBeGreaterThan(a.reads - a.deletes);
  }, 30_000);

  // [ADR-0170] No rule of these kinds writes a row that names a unit, and a unit row is no person's.
  // The two unit kinds are among them here, where a rule's rows name people (`unit-row-storage.ts`).
  it.each([
    ['user', user(0, 'assigned')], ['field', 'assignee_id'], ['position', POSITION], ['team', 'team_reach'], ['queue', 'reach_desk'],
    ['business_unit', 'bu_root'], ['unit_and_subordinates', 'bu_root'],
  ] as const)('%s %s: a row of the rule that names a business unit is removed, and nobody else loses one', async (type, id) => {
    const t = await rig(2, type, id);
    await t.check();
    const people = await t.held('rule');
    expect(people.length).toBeGreaterThan(0);
    const manual = await t.held('manual');
    for (const recipient_type of ['business_unit', 'unit_and_subordinates']) {
      for (const [source, source_id] of [['rule', RULE], ['manual', null]] as const) {
        await t.driver.create('sys_record_share', {
          id: `s_${source}_${recipient_type}`, object_name: 'qa_reach_deal', record_id: 'deal_0', recipient_type, recipient_id: 'bu_root',
          access_level: 'read', source, source_id, organization_id: org(0),
        } as never);
      }
    }

    expect((await t.check()).retired).toBe(1);
    expect(await t.held('rule')).toEqual(people);
    expect(await t.held('manual')).toHaveLength(manual.length + 2);
  }, 30_000);

  it('a position switched off reaches nobody in any organization', async () => {
    const t = await rig(4, 'position', POSITION);
    await t.engine.insert('sys_metadata_activation', { metadata_type: 'position', name: POSITION, active: false }, { context: { isSystem: true } } as never);
    await t.check();
    expect(await t.held('rule')).toEqual([]);
  }, 30_000);
});

describe('a page of holders that cannot be judged', () => {
  it('withdraws nothing from that page, everything owed from the others, and rethrows', async () => {
    const holders = Array.from({ length: REACH_PAGE + 2 }, (_, i) => `u_${String(i).padStart(4, '0')}`);
    const deleted: unknown[] = [];
    let asked = 0;
    const port: DeclaredRuleRecipientCheckPort = {
      aggregate: async () => holders.map((recipient_id) => ({ organization_id: 'org_a', recipient_id, grants: 1 })),
      expandRecipient: async () => { throw new Error('not expanded per organization'); },
      reachAcross: async () => {
        if (asked++ === 0) throw new Error('unreadable in this test');
        return () => false;
      },
      grantScope: (rule) => ({ source: 'rule', source_id: rule.id, organization_id: rule.organization_id }),
      deploymentWide: () => false,
      deleteGrants: async (where) => { deleted.push(where); },
    };
    const projection = (organization_id: string) =>
      ({ id: RULE, recipient_type: 'position', recipient_id: POSITION, active: true, organization_id }) as unknown as SharingRuleRow;
    await expect(withdrawRetiredRecipientsOfDeclaredRule(port, [projection('org_a'), projection('org_b')])).rejects.toThrow(/unreadable in this test/);
    expect(deleted).toEqual([{ source: 'rule', source_id: RULE, organization_id: 'org_a', recipient_id: { $in: holders.slice(REACH_PAGE) } }]);
  });
});

// [#45945] A boot checks every declared rule. What it reads of each is read once for all of them.
describe('which rules hold any grant', () => {
  const answering = (...names: string[]) => async (query: Record<string, unknown>) => {
    const { $in } = (query.where as { source_id: { $in: string[] } }).source_id;
    return names.filter((name) => $in.some((asked) => asked.toLowerCase() === name.toLowerCase())).map((source_id) => ({ source_id, grants: 1 }));
  };

  it('answers the asked rules that hold one, a page of names per read', async () => {
    const names = Array.from({ length: 450 }, (_, i) => `rule_${i}`);
    let reads = 0;
    const holding = await readRulesHoldingGrants((query) => { reads += 1; return answering('rule_3', 'rule_449')(query); }, names);
    expect([...holding!].sort()).toEqual(['rule_3', 'rule_449']);
    expect(reads).toBe(3);
  });

  it('does not know on a database whose groups do not tell the rules apart', async () => {
    expect(await readRulesHoldingGrants(answering('Rule_A'), ['rule_a'])).toBeNull();
    expect(await readRulesHoldingGrants(answering('rule_a'), ['rule_a', 'Rule_A'])).toBeNull();
  });
});

describe('the recipient checks of one boot', () => {
  /** A service over the rig's rows that declares `rules`, and the reads it sends. */
  function serving(t: Awaited<ReturnType<typeof rig>>, rules: Array<{ name: string; recipientType: SharingRuleRecipientType; recipientId: string }>) {
    const service = new SharingRuleService({
      engine: t.engine as never,
      sharing: new SharingService({ engine: t.engine as never }),
      ownershipQueues: () => new OwnershipQueueService({ engine: () => t.engine as never }),
      declaredRules: {
        list: () => rules.map((r) => ({ label: r.name, description: null, object: 'qa_reach_deal', criteria: {}, accessLevel: 'read', active: true, ...r })),
      },
    } as never);
    service.setDeclaredRuleScopes([org(0), org(1)]);
    const sent: string[] = [];
    for (const method of ['find', 'aggregate'] as const) {
      const original = (t.driver[method] as (...args: unknown[]) => unknown).bind(t.driver);
      (t.driver as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => { sent.push(`${method} ${String(args[0])}`); return original(...args); };
    }
    const checkAll = async () => {
      const check = await service.declaredRuleRecipientChecks(new Set(rules.map((r) => r.name)));
      const retired: Record<string, number> = {};
      for (const { name } of rules) retired[name] = await check(name);
      return retired;
    };
    return { service, sent, checkAll };
  }

  it('send as many reads for twenty rules nobody holds as for two', async () => {
    const counts: string[][] = [];
    for (const n of [2, 20]) {
      const t = await rig(2, 'position', POSITION);
      const kinds = ['position', 'user'] as const;
      const s = serving(t, Array.from({ length: n }, (_, i) => ({ name: `qa_unheld_${i}`, recipientType: kinds[i % 2], recipientId: POSITION })));
      expect(Object.values(await s.checkAll())).toEqual(Array(n).fill(0));
      counts.push(s.sent);
    }
    expect(counts[0].length).toBeGreaterThan(0);
    expect(counts[1]).toEqual(counts[0]);
  }, 30_000);

  it('withdraw for each rule what its own check withdraws', async () => {
    const rules: Parameters<typeof serving>[1] = [
      ...KINDS.map(([recipientType, recipientId], i) => ({ name: `qa_many_${i}`, recipientType, recipientId })),
      { name: 'qa_many_user', recipientType: 'user', recipientId: user(0, 'assigned') },
      { name: 'qa_many_field', recipientType: 'field', recipientId: 'assignee_id' },
    ];
    const outcome = async (together: boolean) => {
      const t = await rig(2, 'position', POSITION);
      // Every rule holds what the rig's own rule holds, and one row that names a unit.
      const own = (await t.engine.find('sys_record_share', { where: { source: 'rule' }, limit: 1000, context: SYSTEM } as never)) as Array<Record<string, unknown>>;
      for (const { name } of rules) {
        await t.driver.bulkCreate('sys_record_share', [
          ...own.map((row) => ({ ...row, id: `${name}_${String(row.id)}`, source_id: name })),
          { id: `${name}_unit`, object_name: 'qa_reach_deal', record_id: 'deal_0', recipient_type: 'business_unit', recipient_id: 'bu_root', access_level: 'read', source: 'rule', source_id: name, organization_id: org(0) },
        ] as never);
      }
      const s = serving(t, rules);
      const retired: Record<string, number> = together ? await s.checkAll() : {};
      if (!together) for (const { name } of rules) retired[name] = await s.service.withdrawDeclaredRuleGrantsFromRetiredRecipients(name);
      const left = ((await t.engine.find('sys_record_share', { limit: 10_000, context: SYSTEM } as never)) as Array<Record<string, unknown>>).map((r) => String(r.id)).sort();
      return { retired, left };
    };
    const [together, oneByOne] = [await outcome(true), await outcome(false)];
    expect(together).toEqual(oneByOne);
    for (const { name } of rules) expect(together.retired[name]).toBeGreaterThan(0);
  }, 60_000);

  it('see every holder of every rule, however many the one read answers', async () => {
    const t = await rig(2, 'position', POSITION);
    const [rules, holders] = [5, 2_500];
    const names = Array.from({ length: rules }, (_, i) => `qa_wide_${i}`);
    const rows = names.flatMap((name) => Array.from({ length: holders }, (_, h) => ({
      id: `${name}_${h}`, object_name: 'qa_reach_deal', record_id: 'deal_0', recipient_type: 'user', recipient_id: `usr_gone_${h}`,
      access_level: 'read', source: 'rule', source_id: name, organization_id: org(h % 2),
    })));
    for (let i = 0; i < rows.length; i += 500) await t.driver.bulkCreate('sys_record_share', rows.slice(i, i + 500) as never);
    const s = serving(t, names.map((name) => ({ name, recipientType: 'position', recipientId: POSITION })));
    expect(await s.checkAll()).toEqual(Object.fromEntries(names.map((name) => [name, holders])));
    expect(await t.engine.find('sys_record_share', { where: { source_id: { $in: names } }, limit: 1, context: SYSTEM } as never)).toEqual([]);
  }, 60_000);

  it('are each read on their own when the reads for all of them fail', async () => {
    const t = await rig(2, 'position', POSITION);
    const s = serving(t, [{ name: RULE, recipientType: 'position', recipientId: POSITION }]);
    const reached = await t.reachedOneByOne();
    const aggregate = t.engine.aggregate.bind(t.engine);
    let failures = 1;
    t.engine.aggregate = (async (...args: Parameters<typeof aggregate>) => {
      if (failures-- > 0) throw new Error('unreadable in this test');
      return aggregate(...args);
    }) as typeof t.engine.aggregate;
    expect((await s.checkAll())[RULE]).toBeGreaterThan(0);
    expect(await t.held('rule')).toEqual(reached);
  }, 30_000);

  it('run for the rules whose version is recorded, and one that fails leaves the others checked', async () => {
    const rule = (name: string) => ({ name, label: name, description: null, object: 'qa_reach_deal', criteria: {}, recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true }) as never;
    const declared = [rule('qa_a'), rule('qa_changed'), rule('qa_b'), rule('qa_c')];
    const asked: string[][] = [];
    const checked: string[] = [];
    const warned: unknown[] = [];
    const plan = await prepareDeclaredRuleBackfill({
      engine: {
        find: async () => ['qa_a', 'qa_changed', 'qa_b', 'qa_c'].map((name) => ({
          id: `m_${name}`, rule: name, version: name === 'qa_changed' ? 'older' : declaredRuleVersion(rule(name)),
        })),
        insert: async () => undefined,
        update: async (_object, data, options) => { assertEngineUpdateDispatch(data, options); },
        delete: async (_object, options) => { assertEngineDeleteDispatch(options); },
      },
      rules: {
        listDeclaredRules: async () => declared,
        reconcileDeclaredRule: async () => null,
        declaredRuleRecipientChecks: async (names) => {
          asked.push([...names]);
          return async (name) => {
            checked.push(name);
            if (name === 'qa_a') throw new Error('unreadable in this test');
            return 2;
          };
        },
      },
      logger: { warn: (_message, meta) => { warned.push(meta); } },
    });
    expect(asked).toEqual([['qa_a', 'qa_b', 'qa_c']]);
    expect(checked).toEqual(['qa_a', 'qa_b', 'qa_c']);
    expect(plan.report).toMatchObject({ current: ['qa_a', 'qa_b', 'qa_c'], unserved: ['qa_changed'], recipientsRetired: 4 });
    expect(warned).toEqual([{ rule: 'qa_a', error: 'unreadable in this test' }]);
  });
});
