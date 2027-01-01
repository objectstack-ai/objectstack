// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47507] An organization's assignment rule may name a yes/no field alone as
 * its open work (`!record.is_converted`): the save takes it, and the count the
 * least-loaded pick runs takes the records the expression takes.
 *
 * Both halves read the object's declared columns off the registry, so both run
 * here on a real `ObjectQL` over a real `SqlDriver` (better-sqlite3 `:memory:`),
 * with the shipped rule, queue and member objects and the real save guard. A
 * guard that took a rule the count could not lower would park every record.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SysAssignmentRule, SysQueue, SysQueueMember } from './objects/index.js';
import { bindAssignmentRuleGuards } from './assignment-rule-hooks.js';
import { OwnershipQueueService } from './ownership-queue-service.js';

const ORG = 'org_a';
const LEAD = 'os47507_lead';
const SYS = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as const;
/** The engine's ownership-queue slot (`@objectstack/objectql` assignment-rules, a `Symbol.for` key). */
const OWNERSHIP_QUEUE_SOURCE_SLOT = Symbol.for('objectstack.objectql.ownershipQueueSource');

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect?.();
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  const objects = [
    { name: 'sys_organization', label: 'Organization', systemFields: { tenant: false }, fields: { name: { type: 'text', label: 'Name' } } },
    SysQueue, SysQueueMember, SysAssignmentRule,
    {
      name: LEAD, label: 'Lead',
      fields: { subject: { type: 'text', label: 'Subject' }, is_converted: { type: 'boolean', label: 'Converted' } },
    },
  ];
  for (const o of objects) ql.registry.registerObject(o as never, 'plugin-sharing', 'sys');
  await ql.syncSchemas();
  await driver.create('sys_organization', { id: ORG, name: ORG } as never);
  await ql.insert('sys_queue', { name: 'sales', label: 'Sales', organization_id: ORG }, { context: SYS } as never);
  bindAssignmentRuleGuards(ql as never);
  const queues = new OwnershipQueueService({ engine: () => ql as never });
  (ql as unknown as Record<symbol, unknown>)[OWNERSHIP_QUEUE_SOURCE_SLOT] = () => ({
    resolveQueue: (...args: Parameters<OwnershipQueueService['resolveQueue']>) => queues.resolveQueue(...args),
    expandMembers: async () => ['u_a', 'u_b'],
  });
  const saveRule = (load: string) => ql.insert('sys_assignment_rule', {
    organization_id: ORG, name: 'route_leads', label: 'Route leads', object_name: LEAD,
    recipient_type: 'queue', recipient_id: 'sales', strategy: 'least_loaded', load,
  }, { context: SYS } as never);
  return { ql, driver, saveRule };
}

describe('[#47507] a yes/no field alone as an assignment rule\'s open work', () => {
  it.each([
    ['record.is_converted', [true]],
    ['!record.is_converted', [false]],
    ['record.is_converted == false', [false]],
    ['record.is_converted != true', [false, null]],
  ])('%s saves, and counts exactly the records it is true for', async (load, counted) => {
    for (const value of [true, false, null]) {
      const { ql, driver, saveRule } = await boot();
      await expect(saveRule(load)).resolves.toMatchObject({ load });
      await driver.create(LEAD, { id: 'held', subject: 'Held', owner_id: 'u_a', organization_id: ORG, is_converted: value } as never);
      const [held] = (await driver.find(LEAD, {} as never)) as Array<Record<string, unknown>>;
      expect(held.is_converted ?? null).toBe(value);

      // u_a holds one lead and u_b none. A tie goes to u_a, so u_b is picked only when the held lead counts.
      const lead = (await ql.insert(LEAD, { subject: 'New', organization_id: ORG }, { context: SYS } as never)) as Record<string, unknown>;
      expect([value, lead.owner_id]).toEqual([value, (counted as unknown[]).includes(value) ? 'u_b' : 'u_a']);
    }
  });

  it.each([
    ['record.subject', '`record.subject != null`'],
    ['!record.subject', '`record.subject == null`'],
  ])('%s, a text field, is refused at the save with what to write', async (load, rewrite) => {
    const { driver, saveRule } = await boot();
    const err = await saveRule(load).then(() => null, (e: unknown) => e as { code?: string; fields?: Array<{ field: string; code: string; message: string }> });
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'load', code: 'invalid_value' }] });
    expect(err!.fields![0].message).toContain('"subject" is a "text" field, not a yes/no field');
    expect(err!.fields![0].message).toContain(rewrite);
    expect(await driver.find('sys_assignment_rule', {} as never)).toEqual([]);
  });
});
