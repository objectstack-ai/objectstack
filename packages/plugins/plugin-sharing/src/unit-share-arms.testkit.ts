// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170] One real deployment for the unit-row tests: `ObjectQL`, a
 * `SqlDriver`, the shipped organization, unit, membership, rule and grant
 * objects, and the real sharing middleware over two objects of its own. A
 * request is a call on the engine with a person's context, as every door makes
 * it.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions and is not collected as
 * a suite. It is imported only by tests, so tsup (entry `src/index.ts`) never
 * bundles it into `dist`.
 */

import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization } from '@objectstack/platform-objects/identity';
import { SharingService, type SharingEngine, type SharingServiceOptions } from './sharing-service.js';
import { buildSharingMiddleware } from './sharing-plugin.js';
import { SysRecordShare } from './objects/sys-record-share.object.js';
import { SysSharingRule } from './objects/sys-sharing-rule.object.js';

/** Private: a person reads what they own and what reaches them. */
export const DEAL = 'unit_deal';
/** Open to every member, and to an external member only by a share. */
export const OPEN = 'unit_open';
/** Sits in a queue the queue service gives everybody, owner empty. */
export const QUEUE = 'q_unit';

export const A = 'org_a';
export const B = 'org_b';
export const SYSTEM = { isSystem: true };

const objectDef = (name: string, sharingModel: string) => ({
  name, label: name, sharingModel, fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
});

export interface UnitShareOptions {
  /** `false` leaves the organization object out: a composition with no organizations. */
  readonly organizations?: boolean;
  readonly config?: Record<string, unknown>;
  readonly logger?: SharingServiceOptions['logger'];
  /** What the sharing service reads through: the engine, unless a test stands in front of it. */
  readonly engine?: (ql: ObjectQL) => SharingEngine;
}

export async function bootUnitShares(options: UnitShareOptions = {}) {
  const driver = new SqlDriver((options.config
    ?? { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  const objects = [
    objectDef(DEAL, 'private'), objectDef(OPEN, 'public_read_write'), SysRecordShare, SysSharingRule, SysBusinessUnit, SysBusinessUnitMember,
    ...(options.organizations === false ? [] : [SysOrganization]),
  ];
  for (const object of objects) ql.registerObject(object as never);
  await driver.initObjects(objects.map(({ name }) => ql.getSchema(name) as never));

  const service = new SharingService({
    engine: options.engine?.(ql) ?? (ql as never),
    logger: options.logger,
    ownershipQueues: () => ({ queuesOf: async () => [QUEUE], isMember: async (_user: string, queue: string) => queue === QUEUE }) as never,
  });
  ql.registerMiddleware(buildSharingMiddleware(service) as never, { object: '*' });

  let rows = 0;
  const create = (object: string, data: Record<string, unknown>) => driver.create(object, data as never);
  const idsOf = (found: unknown) => (found as Array<{ id: unknown }>).map(({ id }) => String(id)).sort();

  return {
    driver,
    ql,
    service,
    /** Units under one organization, each `[id, the unit above it]`. */
    async units(organization: string | null, tree: ReadonlyArray<readonly [string, (string | null)?]>) {
      for (const [id, parent] of tree) {
        await create('sys_business_unit', { id, name: id, kind: 'department', active: true, parent_business_unit_id: parent ?? null, organization_id: organization });
      }
    },
    member: (user: string, unit: string, organization: string | null) =>
      create('sys_business_unit_member', { id: `${user}-${unit}`, user_id: user, business_unit_id: unit, organization_id: organization }),
    leave: (user: string, unit: string) => driver.delete('sys_business_unit_member', `${user}-${unit}`),
    /** Records owned by `owner`, one for each id. */
    async records(object: string, ids: readonly string[], extra: Record<string, unknown> = {}) {
      for (const id of ids) await create(object, { id, name: 'seed', amount: 1, owner_id: 'u_owner', organization_id: A, ...extra });
    },
    /** A grant row as a sharing rule writes it, for a unit unless `extra` says otherwise. */
    share: (record: string, recipientId: string, extra: Record<string, unknown> = {}) => create('sys_record_share', {
      id: `share_${++rows}`, grant_key: `key_${rows}`, object_name: DEAL, record_id: record, recipient_type: 'business_unit',
      recipient_id: recipientId, access_level: 'read', source: 'rule', source_id: 'rule_1', organization_id: A, ...extra,
    }),
    /** The ids a person's list returns. */
    list: async (context: Record<string, unknown>, object = DEAL) => idsOf(await ql.find(object, { fields: ['id'] }, { context } as never)),
    count: (context: Record<string, unknown>, object = DEAL) => ql.count(object, {}, { context } as never),
    /** One record by its id: is it returned? */
    get: async (id: string, context: Record<string, unknown>, object = DEAL) =>
      (await ql.findOne(object, { where: { id } }, { context } as never)) != null,
    /** The ids a predicate update by the person writes. */
    async updateMany(context: Record<string, unknown>, object = DEAL) {
      const name = `touched_${++rows}`;
      await ql.update(object, { name }, { where: { name: { $ne: '__never__' } }, multi: true, context } as never);
      return idsOf(await ql.find(object, { where: { name }, fields: ['id'] }, { context: SYSTEM } as never));
    },
    close: () => ql.destroy(),
  };
}

export type UnitShares = Awaited<ReturnType<typeof bootUnitShares>>;
