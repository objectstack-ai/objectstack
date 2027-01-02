// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48182, ADR-0117 D6] A flow tells the holders of a position about a new
// record, only within that record's company, on a real boot: records created
// over REST, the inbox rows each person gets, and the stored notification.
//
//   Group (division, top): Chen, who also holds the position at East
//   ├─ East (company)
//   │  └─ East sales (department): Anna
//   └─ South (company): Bill
//
// A second step of the same flow carries no key and tells every holder, so each
// case shows both answers for one record. Messaging writes the inbox rows inside
// the step (reliable delivery off): once the create answers, the count is final.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type BootOptions, type VerifyStack } from '@objectstack/verify';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { MessagingServicePlugin, INBOX_OBJECT, NOTIFICATION_EVENT_OBJECT } from '@objectstack/service-messaging';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const POSITION = 'nwc_manager';
const DEAL = 'nwc_deal';
const WITHIN = 'nwc.within';
const EVERYONE = 'nwc.everyone';

const tell = (topic: string, more: Record<string, unknown>) => ({
  id: topic.replace('.', '_'), type: 'notify', label: topic,
  config: { topic, recipients: `position:${POSITION}`, channels: ['inbox'], title: '{{ record.name }}', ...more },
});
const app = defineStack({
  manifest: { id: 'com.dogfood.notify-within-company', namespace: 'nwc', version: '0.0.0', type: 'app', name: 'Notify within the company' },
  requires: ['automation', 'triggers'],
  objects: [ObjectSchema.create({
    name: DEAL, label: 'Deal', pluralLabel: 'Deals', sharingModel: 'private',
    fields: { name: Field.text({ label: 'Name', required: true }) },
  })],
  positions: [{ name: POSITION, label: 'Sales manager' }],
  flows: [defineFlow({
    name: 'nwc_tell_managers', label: 'Tell the managers of a new deal', type: 'autolaunched', status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On create', config: { objectName: DEAL, triggerType: 'record-after-create' } },
      tell(WITHIN, { withinRecordCompany: true }),
      tell(EVERYONE, {}),
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'nwc_within' },
      { id: 'e2', source: 'nwc_within', target: 'nwc_everyone' },
      { id: 'e3', source: 'nwc_everyone', target: 'end' },
    ],
  } as never)],
});
const baseline = PermissionSetSchema.parse({
  name: 'nwc_baseline', label: 'Everybody', objects: { [DEAL]: { allowRead: true, allowCreate: true, allowEdit: true } },
});

const PEOPLE = ['zora', 'anna', 'bill', 'chen'] as const;
type Person = (typeof PEOPLE)[number];
const HOLDERS = ['anna', 'bill', 'chen'];

describe('[#48182] a notification to a position, within the record\'s company', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;
  let n = 0;

  /** Create a deal as `who`; answer the company it is stored with and who got each step's message, one entry per message. */
  const deal = async (who: Person, company?: string) => {
    const name = `Deal ${++n}`;
    const res = await stack.apiAs(token[who], 'POST', `/data/${DEAL}`, { name, ...(company ? { owning_company_id: company } : {}) });
    const answer = await res.json() as any;
    expect(res.status, JSON.stringify(answer)).toBe(201);
    const id = String(answer.data?.id ?? answer.record?.id ?? answer.id);
    const told = async (topic: string) => {
      const rows = await ql.find(INBOX_OBJECT, { where: { topic, title: name }, limit: 100, ...SYS }) as Array<{ user_id: string }>;
      return rows.map((row) => PEOPLE.find((person) => userId[person] === row.user_id) ?? row.user_id).sort();
    };
    // One stored notification per step, about this record.
    const events = await ql.find(NOTIFICATION_EVENT_OBJECT, { where: { source_object: DEAL, source_id: id }, limit: 10, ...SYS }) as Array<{ topic: string }>;
    expect(events.map((event) => event.topic).sort()).toEqual([EVERYONE, WITHIN]);
    return {
      company: (await ql.findOne(DEAL, { where: { id }, ...SYS })).owning_company_id ?? null,
      within: await told(WITHIN), everyone: await told(EVERYONE),
    };
  };
  const toCompany = async (unit: string) => {
    const res = await stack.apiAs(admin, 'PATCH', `/data/sys_business_unit/${unit}`, { kind: 'company' });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  beforeAll(async () => {
    // On a build that lets an organization have one company only, the fixture asks for several.
    const options: BootOptions & { companies?: 'any-number' } = {
      companies: 'any-number',
      automation: true,
      extraPlugins: [new RecordChangeTriggerPlugin(), new MessagingServicePlugin({ reliableDelivery: false })],
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name,
      }),
    };
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], options);
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const who of PEOPLE) {
      const email = `nwc-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
    }
    const organization = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId())!;
    for (const [id, kind, parent] of [
      ['nwc_group', 'division', null], ['nwc_east', 'division', 'nwc_group'],
      ['nwc_east_sales', 'department', 'nwc_east'], ['nwc_south', 'division', 'nwc_group'],
    ]) {
      await ql.insert('sys_business_unit', {
        id, name: id, kind, parent_business_unit_id: parent, organization_id: organization, active: true,
      }, SYS);
    }
    // Zora belongs to both companies and holds no position; Chen works at the head office.
    for (const [who, at, primary] of [['zora', 'nwc_east', true], ['zora', 'nwc_south', false], ['chen', 'nwc_group', true]] as const) {
      await ql.insert('sys_business_unit_member', {
        user_id: userId[who], business_unit_id: at, is_primary: primary, organization_id: organization,
      }, SYS);
    }
    for (const [who, at] of [['anna', 'nwc_east_sales'], ['bill', 'nwc_south'], ['chen', 'nwc_group'], ['chen', 'nwc_east']] as const) {
      await ql.insert('sys_user_position', {
        user_id: userId[who], position: POSITION, business_unit_id: at, organization_id: organization,
      }, SYS);
    }
  }, 180_000);
  afterAll(async () => { await stack?.stop?.(); });

  it('with no company and with one, tells every holder, as the step without the key does', async () => {
    expect(await deal('zora')).toEqual({ company: null, within: HOLDERS, everyone: HOLDERS });
    await toCompany('nwc_east');
    expect(await deal('zora')).toEqual({ company: 'nwc_east', within: HOLDERS, everyone: HOLDERS });
  });

  it('with two, tells the company, its departments and the top of the group, each person once', async () => {
    await toCompany('nwc_south');
    expect(await deal('zora', 'nwc_east')).toEqual({ company: 'nwc_east', within: ['anna', 'chen'], everyone: HOLDERS });
    expect(await deal('zora', 'nwc_south')).toEqual({ company: 'nwc_south', within: ['bill', 'chen'], everyone: HOLDERS });
  });

  it('a record of no company tells the top of the group alone', async () => {
    const made = await deal('chen');
    expect(['nwc_east', 'nwc_south']).not.toContain(made.company);
    expect([made.within, made.everyone]).toEqual([['chen'], HOLDERS]);
  });
});
