// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One organization's units, people, queue and sharing rules over a REAL
 * `ObjectQL` on `SqlDriver` (better-sqlite3), for the suites that ask who a
 * dated unit membership or position assignment reaches: the date columns are
 * real `datetime` columns, so what a query compares is what a store compares.
 *
 * The tree: `bu_top` ⊃ `bu_mid` ⊃ `bu_low`, and `bu_side` beside it. The rules
 * share one document each:
 *
 * | rule    | recipient                          | document |
 * |---------|------------------------------------|----------|
 * | `unit`  | `business_unit` `bu_mid`           | `d_unit` |
 * | `tree`  | `unit_and_subordinates` `bu_top`   | `d_tree` |
 * | `queue` | `queue` `q_mid`: `bu_mid`, `p_queue` | `d_queue` |
 * | `post`  | `position` `p_post`                | `d_post` |
 * | `side`  | `business_unit` `bu_side`          | `d_side` |
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions.
 */

import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SysRecordShare } from '../objects/index.js';
import { OwnershipQueueService } from '../ownership-queue-service.js';
import { SharingService } from '../sharing-service.js';
import { SharingRuleService } from '../sharing-rule-service.js';
import { storingPersonRows } from '../unit-row-storage.testkit.js';

export const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] };
export const ORG = 'org_a';
export const DAY = 86_400_000;

type Fields = Record<string, { type: string; name: string; label: string; primary?: boolean }>;

const columns = (texts: string[], others: Record<string, string> = {}): Fields => Object.fromEntries([
  ['id', { type: 'text', name: 'id', label: 'id', primary: true }],
  ...texts.map((name) => [name, { type: 'text', name, label: name }]),
  ...Object.entries(others).map(([name, type]) => [name, { type, name, label: name }]),
]);

const TABLES: Array<[string, Fields, Record<string, unknown>?]> = [
  ['umd_doc', columns(['topic', 'owner_id', 'organization_id']), { sharingModel: 'private' }],
  // The shipped object: its unique `grant_key` is what keeps two writers to one row.
  ['sys_record_share', columns([
    'organization_id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level',
    'source', 'source_id', 'grant_key', 'reason', 'granted_by',
  ]), { isSystem: true, indexes: SysRecordShare.indexes!.filter((index) => index.unique) }],
  ['sys_sharing_rule', columns([
    'organization_id', 'name', 'label', 'description', 'object_name', 'criteria_json', 'recipient_type',
    'recipient_id', 'access_level', 'managed_by',
  ], { active: 'boolean', customized: 'boolean' }), { isSystem: true }],
  ['sys_business_unit', columns(['name', 'parent_business_unit_id', 'manager_user_id', 'organization_id'], { active: 'boolean' }), { isSystem: true }],
  ['sys_business_unit_member', columns(['business_unit_id', 'user_id', 'organization_id'], {
    is_primary: 'boolean', effective_from: 'datetime', effective_to: 'datetime',
  }), { isSystem: true }],
  ['sys_user_position', columns(['user_id', 'position', 'business_unit_id', 'organization_id'], {
    valid_from: 'datetime', valid_until: 'datetime',
  }), { isSystem: true }],
  ['sys_member', columns(['user_id', 'role', 'organization_id']), { isSystem: true }],
  ['sys_team_member', columns(['user_id', 'team_id', 'organization_id']), { isSystem: true }],
  ['sys_user', columns(['name', 'primary_business_unit_id']), { isSystem: true, systemFields: { tenant: false } }],
  ['sys_queue', columns(['name', 'label', 'organization_id']), { isSystem: true }],
  ['sys_queue_member', columns(['queue', 'recipient_type', 'recipient_id', 'organization_id']), { isSystem: true }],
  ['sys_lifecycle_state', columns([], { last_swept_at: 'datetime' }), { isSystem: true, systemFields: { tenant: false } }],
];

const RULES = [
  { name: 'unit', recipient_type: 'business_unit', recipient_id: 'bu_mid' },
  { name: 'tree', recipient_type: 'unit_and_subordinates', recipient_id: 'bu_top' },
  { name: 'queue', recipient_type: 'queue', recipient_id: 'q_mid' },
  { name: 'post', recipient_type: 'position', recipient_id: 'p_post' },
  { name: 'side', recipient_type: 'business_unit', recipient_id: 'bu_side' },
] as const;

export async function bootDatedUnits(options: {
  logger?: { info?: (msg: string, meta?: Record<string, any>) => void; warn: (msg: string, meta?: Record<string, any>) => void };
} = {}) {
  // Rows of people, for a unit too: under rows of units no grant follows a membership date.
  const driver = storingPersonRows(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  for (const [name, fields, extra] of TABLES) ql.registerObject({ name, label: name, fields, ...(extra ?? {}) } as never);
  await driver.initObjects(TABLES.map(([name, fields, extra]) => ({ name, fields, ...(extra ?? {}) }) as never));

  const create = (object: string, row: Record<string, unknown>) => driver.create(object, { organization_id: ORG, ...row } as never);
  for (const [id, parent] of [['bu_top', null], ['bu_mid', 'bu_top'], ['bu_low', 'bu_mid'], ['bu_side', null]]) {
    await create('sys_business_unit', { id, name: id, parent_business_unit_id: parent, active: true });
  }
  await create('sys_queue', { id: 'q1', name: 'q_mid', label: 'Mid' });
  await create('sys_queue_member', { id: 'qm1', queue: 'q_mid', recipient_type: 'business_unit', recipient_id: 'bu_mid' });
  await create('sys_queue_member', { id: 'qm2', queue: 'q_mid', recipient_type: 'position', recipient_id: 'p_queue' });
  for (const rule of RULES) {
    await create('umd_doc', { id: `d_${rule.name}`, topic: rule.name, owner_id: 'u_owner' });
    await create('sys_sharing_rule', {
      id: `srule_${rule.name}`, name: rule.name, label: rule.name, object_name: 'umd_doc',
      criteria_json: JSON.stringify({ topic: rule.name }), recipient_type: rule.recipient_type,
      recipient_id: rule.recipient_id, access_level: 'read', active: true, managed_by: 'admin', customized: false,
    });
  }

  const queues = new OwnershipQueueService({ engine: () => ql as never });
  const sharing = new SharingService({ engine: ql as never });
  const rules = new SharingRuleService({ engine: ql as never, sharing, ownershipQueues: () => queues, logger: options.logger });

  return {
    driver, ql, queues, sharing, rules,
    /** A membership row written straight to the store, so no hook answers it. */
    member: (id: string, userId: string, unit: string, dates: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
      create('sys_business_unit_member', { id, user_id: userId, business_unit_id: unit, is_primary: true, ...dates, ...extra }),
    /** An assignment row written straight to the store. */
    assignment: (id: string, userId: string, position: string, dates: Record<string, unknown> = {}) =>
      create('sys_user_position', { id, user_id: userId, position, ...dates }),
    user: (id: string, primary: string | null = null) => driver.create('sys_user', { id, name: id, primary_business_unit_id: primary } as never),
    primaryUnitOf: async (id: string) => ((await driver.find('sys_user', { where: { id } } as never)) as any[])[0]?.primary_business_unit_id ?? null,
    evaluateAll: async () => { for (const rule of RULES) await rules.evaluateRule(`srule_${rule.name}`, SYSTEM); },
    /** The rules' names `userId` holds a grant of, sorted. */
    sharedWith: async (userId: string): Promise<string[]> => {
      const rows = (await driver.find('sys_record_share', {} as never)) as any[];
      return rows.filter((r) => r.recipient_id === userId).map((r) => String(r.record_id).slice(2)).sort();
    },
    /** Every grant there is, as `user:rule`, sorted. */
    everyGrant: async (): Promise<string[]> => {
      const rows = (await driver.find('sys_record_share', {} as never)) as any[];
      return rows.map((r) => `${r.recipient_id}:${String(r.record_id).slice(2)}`).sort();
    },
    close: () => driver.disconnect?.(),
  };
}

export type DatedUnits = Awaited<ReturnType<typeof bootDatedUnits>>;
