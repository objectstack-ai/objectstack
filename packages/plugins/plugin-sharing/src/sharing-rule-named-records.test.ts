// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule shares the records its criteria name.
 *
 * A rule may name records by their id: one, a list, or every record but one.
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over a better-sqlite3 file,
 * the recycle bin and `SharingServicePlugin`. Every case asks the write of a record
 * (insert, update, restore) and the whole pass, for a rule that shares with a
 * person and for one that shares with a business unit.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { DECLARED_RULE_BACKFILL_OBJECT, declaredRuleVersion, recordDeclaredRuleVersion } from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import type { SharingRuleService } from './sharing-rule-service.js';

const TASK = 'qa_named_task';
const ORG = 'org_named';
const OWNER = 'usr_named_owner';
const READER = 'usr_named_reader';
const UNIT = 'bu_named';
const DECLARED = 'qa_named_declared';
const SYSTEM = { isSystem: true, tenantId: ORG } as const;

interface Booted { kernel: ObjectKernel; ql: ObjectQL; sharing: SharingServicePlugin }

async function boot(file: string, condition?: string, sharedWith = { type: 'user', value: READER }): Promise<Booted> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use({
    name: 'test.named.driver', type: 'standard', version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }));
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.named.package', type: 'standard', version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.registerService('tenancy', { posture: 'isolated' });
      ctx.getService<ObjectQL>('objectql').setTenancyPostureProvider(() => 'isolated');
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.named-records', namespace: 'qa_named', version: '1.0.0', type: 'plugin', name: 'Rules that name records',
        objects: [SysUser, SysMember, SysOrganization, SysRecycleBin, {
          name: TASK, label: 'Task', sharingModel: 'private',
          fields: {
            title: { type: 'text', label: 'Title' },
            owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
            organization_id: { type: 'lookup', reference: 'sys_organization', label: 'Organization' },
          },
        }],
        sharingRules: condition === undefined ? [] : [{
          name: DECLARED, label: 'Named task', object: TASK, type: 'criteria', condition,
          sharedWith, accessLevel: 'read',
        }],
      });
    },
  } as Plugin);
  const sharing = new SharingServicePlugin({ registerShareLinkRoutes: false });
  await kernel.use(sharing);
  await kernel.bootstrap();
  return { kernel, ql: kernel.getService<ObjectQL>('objectql'), sharing };
}

const shutdown = (kernel: ObjectKernel) => Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
const dirs: string[] = [];
const databaseFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'os-named-'));
  dirs.push(dir);
  return join(dir, 'named.db');
};
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const insert = (ql: ObjectQL, object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
const task = (id: string, title = 'open') => ({ id, title, owner_id: OWNER, organization_id: ORG });
async function people(ql: ObjectQL): Promise<void> {
  await insert(ql, 'sys_organization', { id: ORG, name: ORG, slug: 'org-named' });
  for (const id of [OWNER, READER]) await insert(ql, 'sys_user', { id, name: id, email: `${id}@named.test`, email_verified: true });
  await insert(ql, 'sys_business_unit', { id: UNIT, name: UNIT, kind: 'department', active: true, organization_id: ORG });
  await insert(ql, 'sys_business_unit_member', { user_id: READER, business_unit_id: UNIT, organization_id: ORG });
}
const grantsOf = async (ql: ObjectQL, rule: string) =>
  (await ql.find('sys_record_share', { where: { source: 'rule', source_id: rule }, context: { isSystem: true } } as never)) as Array<Record<string, unknown>>;
const recordsOf = async (ql: ObjectQL, rule: string) => (await grantsOf(ql, rule)).map((row) => row.record_id).sort();

const RECIPIENTS = [
  { kind: 'a person', recipient_type: 'user', recipient_id: READER },
  { kind: 'a business unit', recipient_type: 'business_unit', recipient_id: UNIT },
] as const;

/** Of the records `named`, `listed` and `other`, all open, the ones each rule names. */
const CRITERIA = [
  { rule: 'one id', criteria: { id: 'named' }, shared: ['named'] },
  { rule: 'one id by operator', criteria: { id: { $eq: 'named' } }, shared: ['named'] },
  { rule: 'a list of ids', criteria: { id: { $in: ['named', 'listed'] } }, shared: ['listed', 'named'] },
  { rule: 'every id but one', criteria: { id: { $ne: 'other' } }, shared: ['listed', 'named'] },
  { rule: 'every id but a list', criteria: { id: { $nin: ['other', 'listed'] } }, shared: ['named'] },
  { rule: 'an id and another field', criteria: { id: 'named', title: 'open' }, shared: ['named'] },
  { rule: 'an id, the other field not met', criteria: { id: 'named', title: 'closed' }, shared: [] },
  { rule: 'no id', criteria: { title: 'open' }, shared: ['listed', 'named', 'other'] },
] as const;

for (const { kind, ...recipient } of RECIPIENTS) {
  describe(`a sharing rule for ${kind} shares the records its criteria name`, () => {
    let booted: Booted;
    beforeAll(async () => { booted = await boot(databaseFile()); await people(booted.ql); }, 60_000);
    afterAll(async () => { await shutdown(booted.kernel); }, 30_000);

    it.each(CRITERIA)('$rule: on insert, update and restore, as the whole pass does', async ({ criteria, shared }) => {
      const { ql, kernel } = booted;
      const ids = ['named', 'listed', 'other'];
      const rule = await insert(ql, 'sys_sharing_rule', {
        name: `named_${Math.random().toString(36).slice(2)}`, label: 'Named', object_name: TASK, criteria_json: JSON.stringify(criteria),
        ...recipient, access_level: 'edit', active: true, organization_id: ORG,
      }) as { id: string };
      try {
        // The grants go before each write, so each one is answered for by itself.
        const sharedBy = async (write: (id: string) => Promise<unknown>) => {
          await ql.delete('sys_record_share', { where: { source: 'rule', source_id: rule.id }, multi: true, context: { isSystem: true } } as never);
          for (const id of ids) await write(id);
          for (const row of await grantsOf(ql, rule.id)) expect(row).toMatchObject({ ...recipient, access_level: 'edit' });
          return recordsOf(ql, rule.id);
        };
        const inserted = await sharedBy((id) => insert(ql, TASK, task(id)));
        const updated = await sharedBy((id) => ql.update(TASK, { id, owner_id: READER }, { context: SYSTEM } as never));
        const restored = await sharedBy(async (id) => {
          await ql.delete(TASK, { where: { id }, context: SYSTEM } as never);
          const [entry] = await ql.find('sys_recycle_bin', { where: { record_id: id }, context: SYSTEM } as never) as Array<{ id: string }>;
          await ql.restore(entry!.id, { context: SYSTEM } as never);
        });
        expect({ inserted, updated, restored }).toEqual({ inserted: shared, updated: shared, restored: shared });

        const rules = kernel.getService<SharingRuleService>('sharingRules');
        expect(await rules.evaluateRule(rule.id, { isSystem: true } as never))
          .toMatchObject({ matchedRecords: shared.length, grantsCreated: 0, grantsRevoked: 0 });
      } finally {
        await ql.delete('sys_sharing_rule', { where: { id: rule.id }, context: SYSTEM } as never);
        for (const id of ids) await ql.delete(TASK, { where: { id }, context: SYSTEM } as never);
        await ql.delete('sys_recycle_bin', { where: { object_name: TASK }, multi: true, context: SYSTEM } as never);
      }
    }, 60_000);
  });
}

describe('a start leaves a rule the grants its criteria name', () => {
  /** A grant of `rule` on the record `other`, which its criteria do not name. */
  const addGrant = async (ql: ObjectQL, rule: string) => {
    await ql.delete('sys_record_share', { where: { source_id: rule, record_id: 'other' }, multi: true, context: { isSystem: true } } as never);
    const { id: _, ...named } = (await grantsOf(ql, rule))[0]!;
    await ql.insert('sys_record_share', { ...named, id: `shr_${rule}`, grant_key: `extra_${rule}`, record_id: 'other' }, { context: SYSTEM } as never);
    expect(await recordsOf(ql, rule)).toEqual(['named', 'other']);
  };

  it.each(RECIPIENTS)('for a declared rule for $kind whose pass an earlier release has completed, and once', async ({ recipient_type, recipient_id }) => {
    const file = databaseFile();
    const condition = "record.id == 'named'";
    const earlier = createHash('sha256').update(
      `{"accessLevel":"read","active":true,"criteria":{"id":"named"},"object":"${TASK}","recipientId":"${recipient_id}","recipientType":"${recipient_type}"}`,
    ).digest('hex');
    const during = async (body: (booted: Booted) => Promise<void>) => {
      const booted = await boot(file, condition, { type: recipient_type, value: recipient_id });
      try {
        await body(booted);
      } finally {
        await shutdown(booted.kernel);
      }
    };

    await during(async ({ ql, sharing }) => {
      await sharing.declaredRuleBackfillSettled();
      await people(ql);
      for (const id of ['named', 'other']) await insert(ql, TASK, task(id));
      await addGrant(ql, DECLARED);
      await ql.delete(DECLARED_RULE_BACKFILL_OBJECT, { where: { rule: DECLARED }, multi: true, context: { isSystem: true } } as never);
      await recordDeclaredRuleVersion(ql as never, DECLARED, earlier);
    });
    await during(async ({ ql, sharing }) => {
      expect(await sharing.declaredRuleBackfillSettled()).toMatchObject({ completed: [DECLARED], grantsRevoked: 1, grantsCreated: 0 });
      expect(await recordsOf(ql, DECLARED)).toEqual(['named']);
    });
    await during(async ({ sharing }) => {
      expect(await sharing.declaredRuleBackfillSettled()).toMatchObject({ completed: [], current: [DECLARED] });
    });
  }, 120_000);

  it('for a stored rule', async () => {
    const file = databaseFile();
    let booted = await boot(file);
    let rule: string;
    try {
      await people(booted.ql);
      for (const id of ['named', 'other']) await insert(booted.ql, TASK, task(id));
      ({ id: rule } = await insert(booted.ql, 'sys_sharing_rule', {
        name: 'named_stored', label: 'Named', object_name: TASK, criteria_json: JSON.stringify({ id: 'named' }),
        recipient_type: 'user', recipient_id: READER, access_level: 'read', active: true, organization_id: ORG,
      }) as { id: string });
      await addGrant(booted.ql, rule);
    } finally {
      await shutdown(booted.kernel);
    }
    booted = await boot(file);
    try {
      expect(await recordsOf(booted.ql, rule)).toEqual(['named']);
    } finally {
      await shutdown(booted.kernel);
    }
  }, 120_000);

  it('and the version of a rule that names no record by its id is the one it had', () => {
    const version = (criteria: unknown) => declaredRuleVersion({
      name: DECLARED, label: 'Named', object: TASK, criteria, recipientType: 'user', recipientId: READER, accessLevel: 'read', active: true,
    } as unknown as DeclaredSharingRule);
    const earlier = (criteria: unknown) => createHash('sha256').update(
      `{"accessLevel":"read","active":true,"criteria":${JSON.stringify(criteria)},"object":"${TASK}","recipientId":"${READER}","recipientType":"user"}`,
    ).digest('hex');
    for (const criteria of [{ title: 'open' }, { record_id: 'named' }, { $and: [{ id: 'named' }, { title: 'open' }] }]) {
      expect(version(criteria)).toBe(earlier(criteria));
    }
    for (const criteria of [{ id: 'named' }, { id: { $ne: 'other' } }]) expect(version(criteria)).not.toBe(earlier(criteria));
  });
});
