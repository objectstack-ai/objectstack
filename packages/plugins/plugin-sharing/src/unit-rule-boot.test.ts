// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 P3] The boot decides the storage before the first rule hook is bound,
 * so neither a record its seeds write nor its first pass stores rows the other way.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SharingServicePlugin } from './sharing-plugin.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { UNIT_ROW_UPKEEP_JOB_NAME, UnitRowUpkeep } from './unit-row-upgrade.js';
import { storingPersonRows } from './unit-row-storage.testkit.js';
import { RULE_WRITE_OBJECTS } from './unit-rule-rows.js';
import { startPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, ORG } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, RULE, UNIT, type UnitDatabase } from './__tests__/unit-rule-pass.testkit.js';

let t: UnitDatabase;
let plugin: SharingServicePlugin;
let listening: () => Promise<void>;
let warnings: () => string[];
afterEach(async () => { vi.restoreAllMocks(); await t?.close(); });

/** Starts the plugin over a deployment of five records and a unit of four, up to the first pass, and answers the kinds of row the rule has. */
async function start({ found = async () => {}, seeds = async () => {}, unitRows = true, jobs }: { found?: () => Promise<unknown>; seeds?: () => Promise<unknown>; unitRows?: boolean; jobs?: unknown } = {}) {
  t = await bootUnitDatabase(DATABASES[0]!, { unitRows: false, recordHooks: true });
  if (!unitRows) storingPersonRows(t.one.driver);
  await t.unit(4);
  await t.deals(5);
  await t.rule();
  await found();
  const started = await startPlugin(t.one, { seeds, services: jobs ? { job: jobs } : {} });
  plugin = started.plugin;
  listening = started.listening;
  warnings = () => started.said('warn');
  return (await t.rowsOf(RULE)).map((row) => row.recipient_type);
}

describe('[ADR-0170 P3] the first pass of a boot', () => {
  it('stores a row for the unit where the storage says so', async () => {
    expect(await start()).toEqual(Array(5).fill('business_unit'));
  });

  it('stores a row for each person where it does not', async () => {
    expect(await start({ unitRows: false })).toEqual(Array(20).fill('user'));
  });

  it('a record a seed writes between the two stores the row for the unit', async () => {
    let stored: unknown;
    await start({ seeds: async () => {
      await t.one.ql.insert(DEAL, { id: 'seeded', stage: 'open', owner_id: 'u_owner', organization_id: ORG }, { context: { isSystem: true } } as never);
      stored = (await t.rowsOf(RULE)).filter((row) => row.record_id === 'seeded').map((row) => row.recipient_type);
    } });
    expect(stored).toEqual(['business_unit']);
  });

  it('removes a row for the unit whose rule is gone, and one whose rule is off', async () => {
    const row = (rule: string) => t.create('sys_record_share', {
      id: `shr_${rule}`, grant_key: rule, object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: UNIT,
      access_level: 'read', source: 'rule', source_id: rule, organization_id: ORG,
    });
    expect(await start({ found: async () => {
      await t.rule({ id: 'srule_off', name: 'off', active: false });
      await row('srule_gone');
      await row('srule_off');
    } })).toHaveLength(5);
    expect(await t.rowsOf('srule_gone')).toEqual([]);
    expect(await t.rowsOf('srule_off')).toEqual([]);
  });
});

describe('[ADR-0172 D5] a rule that takes its unit from the record, where grants are stored for each person', () => {
  it('is named by the start, once the server listens and no visitor waits for the read', async () => {
    const report = vi.spyOn(SharingRuleService.prototype, 'reportUnservedRecordUnitRules');
    await start({ unitRows: false });
    expect(report).not.toHaveBeenCalled();
    await listening();
    await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
  });

  it('is not looked for where grants name a unit', async () => {
    const report = vi.spyOn(SharingRuleService.prototype, 'reportUnservedRecordUnitRules');
    await start();
    await listening();
    expect(report).not.toHaveBeenCalled();
  });

  it('the report names each active one and no other rule', async () => {
    t = await bootUnitDatabase(DATABASES[0]!, { unitRows: false });
    const fromRecord = { recipient_type: 'field', recipient_id: 'unit_id', recipient_expand_as: 'business_unit' };
    await t.rule();
    await t.rule({ id: 'srule_record', name: 'from_record', ...fromRecord });
    await t.rule({ id: 'srule_record_off', name: 'from_record_off', active: false, ...fromRecord });
    t.one.rules.storePersonRows('the test says so');
    await t.one.rules.reportUnservedRecordUnitRules();
    expect(t.one.log.filter((line) => line.level === 'error').map((line) => line.message))
      .toEqual([expect.stringMatching(/'from_record' takes its business unit from a field of the record, .+ so it shares with nobody/)]);
  });
});

describe('[ADR-0170 D7] the check between starts', () => {
  const jobService = () => {
    const handlers = new Map<string, () => Promise<unknown>>();
    return {
      handlers,
      schedule: vi.fn(async (name: string, _schedule: unknown, handler: () => Promise<unknown>) => { handlers.set(name, handler); }),
      cancel: vi.fn(async (_name: string) => {}),
    };
  };

  it('is a job that waits for the passes of the start, runs after them, and ends with the plugin', async () => {
    const jobs = jobService();
    await start({ jobs });
    const run = jobs.handlers.get(UNIT_ROW_UPKEEP_JOB_NAME)!;
    const [first] = await t.rowsOf(RULE);
    await t.one.driver.update('sys_record_share', first!.id, { recipient_type: 'user', recipient_id: 'bu_sales_u0', grant_key: 'of a person' });
    expect(await run()).toMatchObject({ outcome: 'degraded' });
    expect((await t.rowsOf(RULE)).filter((row) => row.recipient_type === 'user')).toHaveLength(1);

    await listening();
    expect(await run()).toBeUndefined();
    expect((await t.rowsOf(RULE)).map((row) => row.recipient_type)).toEqual(Array(5).fill('business_unit'));
    expect(warnings().filter((message) => message.includes('between starts'))).toEqual([]);

    await plugin.destroy();
    expect(jobs.cancel).toHaveBeenCalledWith(UNIT_ROW_UPKEEP_JOB_NAME);
  });

  it('follows a look before the passes of the start', async () => {
    const look = vi.spyOn(UnitRowUpkeep.prototype, 'beforeBootPasses').mockImplementation(async () => {
      expect((await t.rowsOf(RULE)).map((row) => row.recipient_type)).toEqual(['user']);
    });
    await start({ found: async () => {
      await t.create('sys_record_share', {
        id: 'shr_old', grant_key: 'old', object_name: DEAL, record_id: 'd00000', recipient_type: 'user', recipient_id: 'bu_sales_u0',
        access_level: 'read', source: 'rule', source_id: RULE, organization_id: ORG,
      });
    } });
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('is not made where grants are stored for each person', async () => {
    const jobs = jobService();
    await start({ jobs, unitRows: false });
    expect(jobs.handlers.has(UNIT_ROW_UPKEEP_JOB_NAME)).toBe(false);
  });

  it('is missed with one warning where there is no job service', async () => {
    await start();
    expect(warnings().filter((message) => message.includes('between starts'))).toHaveLength(1);
  });

  it('a start removes a row for a unit under a rule for a person, and names a rule its object cannot serve', async () => {
    await start({ found: async () => {
      await t.rule({ id: 'srule_person', name: 'person', recipient_type: 'user', recipient_id: 'u_one' });
      await t.create('sys_record_share', {
        id: 'shr_wrong', grant_key: 'wrong', object_name: DEAL, record_id: 'd00000', recipient_type: 'business_unit', recipient_id: UNIT,
        access_level: 'read', source: 'rule', source_id: 'srule_person', organization_id: ORG,
      });
      await t.rule({ id: 'srule_far', name: 'far', object_name: 'elsewhere' });
      const text = (label: string) => ({ type: 'text', label });
      t.one.ql.registerObject({ name: 'elsewhere', label: 'Elsewhere', sharingModel: 'private', fields: { stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization') } } as never);
      await t.one.ql.syncObjectSchema('elsewhere');
      const forObject = t.one.ql.getDriverForObject.bind(t.one.ql);
      const { supports } = t.one.driver as unknown as { supports: { fixedReadLeaves: string[] } };
      const far = Object.create(t.one.driver, {
        supports: { value: { ...supports, fixedReadLeaves: supports.fixedReadLeaves.filter((leaf) => leaf !== 'UnitSharedRecordIds') } },
      });
      vi.spyOn(t.one.ql, 'getDriverForObject').mockImplementation((object: string) => (object === 'elsewhere' ? far : forObject(object)));
    } });
    expect((await t.rowsOf('srule_person')).map((row) => row.recipient_type)).toEqual(Array(5).fill('user'));
    expect(warnings().filter((message) => message.includes('shares nothing'))).toEqual([expect.stringContaining("'far' shares nothing")]);
    const another = { id: 'srule_new', organization_id: ORG, name: 'another', label: 'Another', object_name: 'elsewhere', criteria_json: '{"stage":"open"}', recipient_type: 'business_unit', recipient_id: UNIT, access_level: 'read', active: true };
    const context = { userId: 'u_admin', organizationId: ORG, tenantId: ORG, positions: [], permissions: [] };
    await expect(t.one.ql.insert('sys_sharing_rule', another, { context } as never)).rejects.toMatchObject({ code: 'SHARING_NOT_ENABLED' });
  });

  it('and the switch of a declared rule asks for a transaction or a savepoint, as every write of a rule does', async () => {
    await start();
    const asked = [...((t.one.ql as any).hooks as Map<string, Array<any>>).values()].flat()
      .filter((entry) => entry.requireTransaction).map((entry) => `${entry.object} ${entry.requireTransaction}`);
    expect(new Set(asked)).toEqual(new Set([
      // Inside an open transaction, a savepoint of it: a write that fails leaves nothing behind when the caller commits.
      ...RULE_WRITE_OBJECTS.map((object) => `${object} savepoint`),
      // The save of a record whose unit a rule may name.
      `${DEAL} savepoint`,
      // The count of an organization's companies (`company-limit-guard.ts`).
      'sys_business_unit true',
    ]));
  });
});
