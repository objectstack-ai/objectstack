// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0053 D-D1 items 11-18, ADR-0131 D2] A packaged sharing rule whose
// condition names a day reads that day in the organization of each record,
// under a real wall with two organizations in two zones.
//
// Both ways a rule reaches a record must agree: the hook that runs when the
// record is saved, and the pass over records that already exist. The pass is
// asked twice: by an evaluation, and by a cold start over the same database,
// which runs before the server listens. A cold start that read another day
// would withdraw what the save had granted.
//
// An organization that changes its time zone moves the day with no record
// saved: the shares follow while the server runs, both ways, and a cold start
// after it agrees.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import type { ISharingRuleService } from '@objectstack/spec/contracts';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const SYS = { isSystem: true } as const;
const OBJECT = 'odw_event';
const DECLARED = 'odw_before_day';
const D = '2031-03-10';
const at = (hours: number) => new Date(Date.parse(`${D}T00:00:00.000Z`) + hours * 3_600_000).toISOString();

/** Instants in hours from D's midnight UTC. "Before D" holds a different set in each zone. */
const RECORDS = { early: -30, eastern: -6, western: 2, late: 30 } as const;
type Name = keyof typeof RECORDS;
const NAMES = Object.keys(RECORDS) as Name[];

const ORGANIZATIONS = [
  { slug: 'odw-east', zone: 'Asia/Shanghai', before: ['early'] },
  { slug: 'odw-west', zone: 'America/New_York', before: ['early', 'eastern', 'western'] },
] as const;

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.organization-day-walled', namespace: 'odw', version: '0.0.0', type: 'app',
    name: 'Organization Day Walled Fixture', description: 'A packaged sharing rule that names a day.',
  },
  objects: [ObjectSchema.create({
    name: OBJECT, label: 'Event', pluralLabel: 'Events', sharingModel: 'private',
    fields: {
      name: Field.text({ label: 'Name', required: true }),
      starts_at: Field.datetime({ label: 'Starts' }),
      reader_id: Field.lookup('sys_user', { label: 'Reader' }),
    },
  } as never)],
  sharingRules: [{
    name: DECLARED, label: 'Events before the day', object: OBJECT, type: 'criteria',
    condition: `record.starts_at < "${D}"`, sharedWith: { type: 'field', value: 'reader_id' }, accessLevel: 'read',
  }],
} as never);

describe('a sharing rule that names a day, under a wall', () => {
  let stack: VerifyStack;
  let ql: any;
  let dir: string;
  const previous = process.env.OS_TENANCY_POSTURE;
  const organizationId = {} as Record<string, string>;
  const recordId = {} as Record<string, string>;
  const storedRuleIds: string[] = [];

  const boot = async () => {
    stack = await bootStack(fixture as never, { multiTenant: 'posture-only', databaseFile: join(dir, 'day.db') });
    ql = await stack.kernel.getServiceAsync('objectql');
  };
  /** Per organization, the records `source` shares. */
  const shared = async (source: string) => {
    const rows = (await ql.find('sys_record_share', { where: { source: 'rule', source_id: source }, limit: 100, context: SYS })) as any[];
    return new Set(rows.map((r) => String(r.record_id)));
  };
  const sharedByOrganization = async (sourceFor: (index: number) => string) => {
    const out: Record<string, string[]> = {};
    for (const [index, { slug }] of ORGANIZATIONS.entries()) {
      const held = await shared(sourceFor(index));
      out[slug] = NAMES.filter((name) => held.has(recordId[`${slug}/${name}`]));
    }
    return out;
  };
  const expected = Object.fromEntries(ORGANIZATIONS.map(({ slug, before }) => [slug, [...before]]));
  const declared = () => sharedByOrganization(() => DECLARED);
  const stored = () => sharedByOrganization((index) => storedRuleIds[index]);

  beforeAll(async () => {
    process.env.OS_TENANCY_POSTURE = 'isolated';
    dir = mkdtempSync(join(tmpdir(), 'organization-day-walled-'));
    await boot();
    const settings = stack.kernel.getService('settings') as {
      set(namespace: string, key: string, value: unknown, ctx: Record<string, unknown>): Promise<unknown>;
    };
    const rules = stack.kernel.getService('sharingRules') as ISharingRuleService;
    for (const { slug, zone } of ORGANIZATIONS) {
      const email = `${slug}@verify.test`;
      const token = await stack.signUp(email);
      const created = await stack.apiAs(token, 'POST', '/auth/organization/create', { name: slug, slug });
      expect(created.status, await created.clone().text()).toBe(200);
      const organization = String(((await created.json()) as { id: string }).id);
      organizationId[slug] = organization;
      await settings.set('localization', 'timezone', zone, { isSystem: true, tenantId: organization });
      const context = { isSystem: true, tenantId: organization };
      const user = String((await ql.findOne('sys_user', { where: { email }, context: SYS })).id);
      const owner = String((await ql.insert('sys_user', { name: `${slug} owner`, email: `owner-${email}`, email_verified: true }, { context: SYS })).id);
      const rule = await rules.defineRule({
        name: `${slug.replace('-', '_')}_before`, label: 'Before the day', object: OBJECT,
        criteria: { starts_at: { $lt: D } }, recipientType: 'user', recipientId: user, accessLevel: 'read',
      }, context as never);
      storedRuleIds.push(String(rule.id));
      for (const name of NAMES) {
        const row = await ql.insert(OBJECT, { name, starts_at: at(RECORDS[name]), reader_id: user, owner_id: owner, organization_id: organization }, { context });
        recordId[`${slug}/${name}`] = String(row.id);
      }
    }
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (previous === undefined) delete process.env.OS_TENANCY_POSTURE; else process.env.OS_TENANCY_POSTURE = previous;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('a save shares the records before the day of their own organization', async () => {
    expect({ declared: await declared(), stored: await stored() }).toEqual({ declared: expected, stored: expected });
  });

  it('an evaluation of the packaged rule keeps exactly what the saves granted', async () => {
    const rules = stack.kernel.getService('sharingRules') as ISharingRuleService;
    const pass = await rules.evaluateRule(DECLARED, SYS as never);
    expect(pass).toMatchObject({ matchedRecords: 4, grantsCreated: 0, grantsRevoked: 0 });
    expect(await declared()).toEqual(expected);
  });

  it('a cold start brings grants held under another reading in line, and the next one changes nothing', async () => {
    // As the previous release left them: every rule judged on the UTC day, and
    // the packaged rule's pass recorded under a version that says so.
    const utc = ['early', 'eastern'];
    const grants = (await ql.find('sys_record_share', { where: { source: 'rule' }, limit: 100, context: SYS })) as any[];
    const template = grants[0];
    await ql.delete('sys_record_share', { where: { source: 'rule' }, multi: true, context: SYS });
    for (const [index, { slug }] of ORGANIZATIONS.entries()) {
      const recipient = grants.find((g) => g.organization_id === organizationId[slug]).recipient_id;
      for (const source_id of [DECLARED, storedRuleIds[index]]) {
        for (const name of utc) {
          const { id: _id, created_at: _c, updated_at: _u, ...rest } = template;
          await ql.insert('sys_record_share', {
            ...rest, source_id, recipient_id: recipient, record_id: recordId[`${slug}/${name}`], organization_id: organizationId[slug],
          }, { context: { isSystem: true, tenantId: organizationId[slug] } });
        }
      }
    }
    const [marker] = (await ql.find('sys_sharing_rule_backfill', { where: { rule: DECLARED }, context: SYS })) as any[];
    if (marker) await ql.update('sys_sharing_rule_backfill', { id: marker.id, version: 'before' }, { context: SYS });
    else await ql.insert('sys_sharing_rule_backfill', { rule: DECLARED, version: 'before', completed_at: at(0) }, { context: SYS });
    const held = { 'odw-east': utc, 'odw-west': utc };
    expect({ declared: await declared(), stored: await stored() }).toEqual({ declared: held, stored: held });

    for (const start of ['first', 'second']) {
      await stack.stop();
      await boot();
      await expect.poll(async () => ({ declared: await declared(), stored: await stored() }), { timeout: 20_000, message: `${start} start` })
        .toEqual({ declared: expected, stored: expected });
    }
  }, 240_000);

  it('a change of time zone moves the shares of the rules that name a day, and no other', async () => {
    const settings = stack.kernel.getService('settings') as {
      set(namespace: string, key: string, value: unknown, ctx: Record<string, unknown>): Promise<unknown>;
    };
    const rules = stack.kernel.getService('sharingRules') as ISharingRuleService;
    const [east, west] = ORGANIZATIONS.map(({ slug }) => organizationId[slug]);
    const setZone = (organization: string, zone: string) =>
      settings.set('localization', 'timezone', zone, { isSystem: true, tenantId: organization });
    const recorded = async () => ((await ql.find('sys_sharing_rule_backfill', { where: { rule: DECLARED }, context: SYS })) as any[]).length;
    expect(await recorded()).toBe(1);

    // A rule that names no day, one of its shares taken away behind its back:
    // only an evaluation of that rule would write it again.
    const plain = await rules.defineRule({
      name: 'odw_east_named', label: 'Named', object: OBJECT, criteria: { name: 'late' },
      recipientType: 'user', recipientId: String((await ql.findOne('sys_user', { where: { email: 'odw-east@verify.test' }, context: SYS })).id), accessLevel: 'read',
    }, { isSystem: true, tenantId: east } as never);
    await rules.evaluateRule(String(plain.id), SYS as never);
    expect(await shared(String(plain.id))).toEqual(new Set([recordId['odw-east/late']]));
    await ql.delete('sys_record_share', { where: { source: 'rule', source_id: String(plain.id) }, multi: true, context: SYS });

    // The two organizations trade zones: one day starts later, the other earlier.
    await setZone(east, ORGANIZATIONS[1].zone);
    await setZone(west, ORGANIZATIONS[0].zone);
    const traded = { 'odw-east': [...ORGANIZATIONS[1].before], 'odw-west': [...ORGANIZATIONS[0].before] };
    await expect.poll(async () => ({ declared: await declared(), stored: await stored(), recorded: await recorded() }), { timeout: 20_000 })
      .toEqual({ declared: traded, stored: traded, recorded: 1 });
    expect(await shared(String(plain.id))).toEqual(new Set());

    await stack.stop();
    await boot();
    expect({ declared: await declared(), stored: await stored() }).toEqual({ declared: traded, stored: traded });
  }, 240_000);
});
