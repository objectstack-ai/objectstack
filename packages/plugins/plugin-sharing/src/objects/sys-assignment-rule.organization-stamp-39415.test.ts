// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An assignment rule created by an organization's administrator, with no
 * organization in the body, lands in that administrator's organization (the
 * Setup form's create). Before the fix the object declared its own
 * `organization_id`, `required`, so the record validator refused the write
 * ("Organization is required") before the platform could stamp the column,
 * and Setup, whose form has no organization input, could not create a rule.
 *
 * ## Why a real engine and driver
 *
 * The stamp is a chain, not a line: registration injects the platform's
 * tenant column (`applySystemFields`), the validator leaves that column to the
 * platform, and the SQL driver fills it from the write's organization
 * (`injectTenantOnInsert`). A double proves none of that. So these cases run
 * the shipped `sys_assignment_rule` and `sys_queue` definitions through a real
 * `ObjectQL` over a real `SqlDriver` on better-sqlite3 `:memory:`, with the
 * save guard bound, and read the stored rows straight off the driver. The
 * engine's `insert` is the call the data API's create makes; the HTTP layer
 * and plugin-security's tenant wall are not composed here.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SysAssignmentRule } from './sys-assignment-rule.object.js';
import { SysQueue } from './sys-queue.object.js';
import { SysQueueMember } from './sys-queue-member.object.js';
import { bindAssignmentRuleGuards } from '../assignment-rule-hooks.js';
import { OwnershipQueueService } from '../ownership-queue-service.js';

const ORG_A = 'org_a';
const ORG_B = 'org_b';
const TARGET = 'os39415_ticket';
/** The engine's ownership-queue slot (`@objectstack/objectql` assignment-rules, a `Symbol.for` key). */
const OWNERSHIP_QUEUE_SOURCE_SLOT = Symbol.for('objectstack.objectql.ownershipQueueSource');

const ORG_FIELDS = {
  id: { type: 'text', name: 'id', label: 'Id', primary: true },
  name: { type: 'text', name: 'name', label: 'Name' },
};

const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] } as unknown as ExecutionContext;

/** A signed-in administrator whose active organization is `organization`. */
const adminOf = (organization: string): ExecutionContext => ({
  userId: `u_admin_${organization}`,
  tenantId: organization,
  positions: [],
  permissions: [],
} as unknown as ExecutionContext);

/** The body the Setup form sends: every visible field, no organization. */
const setupBody = (name: string) => ({
  name,
  label: 'Route repairs',
  object_name: TARGET,
  recipient_type: 'queue',
  recipient_id: 'repair',
  strategy: 'round_robin',
});

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect?.();
  vi.unstubAllEnvs();
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  // A walled deployment, read by the registry at construction: it provisions
  // the tenant column's index on that posture.
  vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  // The real `sys_organization` carries no tenant column of its own.
  ql.registerObject({ name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: ORG_FIELDS } as never);
  ql.registerObject(SysQueue as never);
  ql.registerObject(SysQueueMember as never);
  ql.registerObject(SysAssignmentRule as never);
  // An owned object, so it carries the ownership-queue column a rule routes by.
  ql.registerObject({ name: TARGET, label: 'Ticket', fields: { subject: { type: 'text', name: 'subject', label: 'Subject' } } } as never);
  const registered = (name: string) => ql.registry.getObject(name) as unknown as { fields: Record<string, unknown> };
  await driver.initObjects(['sys_organization', 'sys_queue', 'sys_queue_member', 'sys_assignment_rule', TARGET].map(registered) as never);
  for (const id of [ORG_A, ORG_B]) await driver.create('sys_organization', { id, name: id } as never);
  bindAssignmentRuleGuards(ql as never);
  // The ownership-queue service the engine's assignment seam resolves a
  // queue target through, in the slot the ObjectQL plugin fills at boot.
  const queues = new OwnershipQueueService({ engine: () => ql as never });
  (ql as unknown as Record<symbol, unknown>)[OWNERSHIP_QUEUE_SOURCE_SLOT] = () => queues;
  const storedRules = async () =>
    ((await driver.find('sys_assignment_rule', {} as never)) as Array<Record<string, unknown>>)
      .map((r) => ({ name: r.name, organization_id: r.organization_id }));
  return { ql, driver, registered, storedRules };
}

describe('sys_assignment_rule — a rule created with no organization is stamped with the caller\'s', () => {
  it('an organization administrator\'s create with no organization_id is stored in that organization', async () => {
    const { ql, storedRules } = await boot();

    const created = await ql.insert('sys_assignment_rule', setupBody('route_repairs'), { context: adminOf(ORG_A) } as never);

    expect((created as Record<string, unknown>).organization_id).toBe(ORG_A);
    expect(await storedRules()).toEqual([{ name: 'route_repairs', organization_id: ORG_A }]);
  });

  it('each administrator\'s rule lands in their own organization', async () => {
    const { ql, storedRules } = await boot();

    await ql.insert('sys_assignment_rule', setupBody('route_a'), { context: adminOf(ORG_A) } as never);
    await ql.insert('sys_assignment_rule', setupBody('route_b'), { context: adminOf(ORG_B) } as never);

    expect(await storedRules()).toEqual([
      { name: 'route_a', organization_id: ORG_A },
      { name: 'route_b', organization_id: ORG_B },
    ]);
  });

  it('the rule rides the same platform tenant column as sys_queue', async () => {
    const { registered } = await boot();

    // One mechanism: the column `sys_queue` is stamped through, field for field.
    expect(registered('sys_assignment_rule').fields.organization_id).toEqual(registered('sys_queue').fields.organization_id);
    expect(registered('sys_assignment_rule').fields.organization_id).toMatchObject({ system: true, reference: 'sys_organization' });
    // Its index is the platform's too, provisioned with the column.
    const indexes = (registered('sys_assignment_rule') as { indexes?: Array<{ fields: string[] }> }).indexes ?? [];
    expect(indexes.filter((i) => i.fields.length === 1 && i.fields[0] === 'organization_id')).toHaveLength(1);
  });

  it('a row that names its organization keeps it: the stamp fills only an absent one', async () => {
    const { ql, storedRules } = await boot();

    await ql.insert('sys_assignment_rule', { ...setupBody('route_seeded'), organization_id: ORG_B }, { context: SYSTEM } as never);

    expect(await storedRules()).toEqual([{ name: 'route_seeded', organization_id: ORG_B }]);
  });

  it('non-null still holds: a create that lands in no organization is refused, naming organization_id, and stores nothing', async () => {
    const { ql, storedRules } = await boot();
    const noOrganization = { userId: 'u_orphan', positions: [], permissions: [] } as unknown as ExecutionContext;

    const refusal = await ql.insert('sys_assignment_rule', setupBody('route_orphan'), { context: noOrganization } as never)
      .then(() => null, (e: unknown) => e as { code?: string; fields?: Array<{ field: string; code: string }> });

    expect(refusal).not.toBeNull();
    expect(refusal!.code).toBe('VALIDATION_FAILED');
    expect(refusal!.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'organization_id', code: 'required' })]));
    expect(await storedRules()).toEqual([]);
  });
});

describe('sys_assignment_rule — the stamped rule lists and routes in its organization', () => {
  it('the created rule lists for its organization and routes that organization\'s new records, and no other\'s', async () => {
    const { ql, driver } = await boot();
    // The queue the Setup form's rule names, authored in the same organization a minute earlier.
    await ql.insert('sys_queue', { name: 'repair', label: 'Repair crew' }, { context: adminOf(ORG_A) } as never);
    await ql.insert('sys_assignment_rule', setupBody('route_repairs'), { context: adminOf(ORG_A) } as never);

    const listed = (await ql.find('sys_assignment_rule', { where: { organization_id: ORG_A } } as never, { context: adminOf(ORG_A) } as never)) as Array<Record<string, unknown>>;
    expect(listed.map((r) => [r.name, r.organization_id])).toEqual([['route_repairs', ORG_A]]);

    await ql.insert(TARGET, { subject: 'Leaking tap' }, { context: adminOf(ORG_A) } as never);
    await ql.insert(TARGET, { subject: 'Broken door' }, { context: adminOf(ORG_B) } as never);

    const tickets = ((await driver.find(TARGET, {} as never)) as Array<Record<string, unknown>>)
      .map((t) => ({ subject: t.subject, organization_id: t.organization_id, queue: t.queue ?? null }));
    // The rule evaluated: organization A's ticket sits in the rule's queue (the
    // queue has no members, so it parks there); organization B's is untouched.
    expect(tickets).toEqual([
      { subject: 'Leaking tap', organization_id: ORG_A, queue: 'repair' },
      { subject: 'Broken door', organization_id: ORG_B, queue: null },
    ]);
  });

  it('an update by the rule\'s own administrator cannot move it to another organization: the value is dropped, the rule stays', async () => {
    // The tenant column is the platform's, read-only to a non-system write, as
    // on `sys_queue`. With the object's own declaration the same update moved
    // the rule into organization B. (A supplied organization on an INSERT is
    // not judged here: the security plugin's write wall refuses a foreign one
    // on a walled deployment, reading the column by name, as before.)
    const { ql, storedRules } = await boot();
    const created = (await ql.insert('sys_assignment_rule', setupBody('route_kept'), { context: adminOf(ORG_A) } as never)) as Record<string, unknown>;

    await ql.update('sys_assignment_rule', { id: created.id, organization_id: ORG_B }, { context: adminOf(ORG_A) } as never);

    expect(await storedRules()).toEqual([{ name: 'route_kept', organization_id: ORG_A }]);
  });
});
