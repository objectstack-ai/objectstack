// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46271, ADR-0117 D6] A sharing rule that finds its people by position and
// shares each record only within its company, on a real boot: signed-in people
// over REST, their lists, a record opened by its id and an edit of it.
//
//   Group (division, top): Chen
//   ├─ East (company)
//   │  └─ East sales (department): Anna
//   └─ South (company): Bill
//
// All three hold one position. Zora works at East, belongs to South as well, holds
// no position and owns every record, so whatever the three reach they reach by a
// rule. The last case adds three people who belong to a company, and an object
// whose default visibility says "own company" (#46270) beside such a rule.
//
// ⛔ It proves whom this rule shares with. It is no proof that the companies of a
// group are kept apart: a record reaches people by other ways too.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type BootOptions, type VerifyStack } from '@objectstack/verify';
import { defineStack, P } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { ruleRegrantQueue } from '@objectstack/plugin-sharing';

const SYS = { context: { isSystem: true } } as const;
const POSITION = 'wco_manager';
/** Shared within the company; shared with every holder; shared by a rule the administrator makes. */
const DEAL = 'wco_deal';
const NOTE = 'wco_note';
const OFFER = 'wco_offer';
/** Own company reads, the owner changes: with no rule, and with a rule that shares within the company. */
const STOCK = 'wco_stock';
const SALE = 'wco_sale';

const objects = [DEAL, NOTE, OFFER, STOCK, SALE].map((name) => ObjectSchema.create({
  name, label: name, pluralLabel: `${name}s`, sharingModel: name === STOCK || name === SALE ? 'company_read' : 'private',
  fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
}));
const rule = (name: string, object: string, more: Record<string, unknown>) => ({
  name, label: name, object, type: 'criteria' as const, accessLevel: 'edit' as const,
  condition: P`record.stage == "open"`, sharedWith: { type: 'position' as const, value: POSITION, ...more },
});

const app = defineStack({
  manifest: { id: 'com.dogfood.within-company', namespace: 'wco', version: '0.0.0', type: 'app', name: 'Within the company' },
  objects,
  positions: [{ name: POSITION, label: 'Sales manager' }],
  sharingRules: [
    rule('wco_deals_within', DEAL, { withinRecordCompany: true }), rule('wco_notes_everyone', NOTE, {}),
    rule('wco_sales_within', SALE, { withinRecordCompany: true }),
  ],
});
const baseline = PermissionSetSchema.parse({
  name: 'wco_baseline', label: 'Everybody',
  objects: Object.fromEntries(objects.map(({ name }) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowTransfer: true }])),
});

const PEOPLE = ['zora', 'anna', 'bill', 'chen'] as const;
type Person = (typeof PEOPLE)[number];
const HOLDERS = ['anna', 'bill', 'chen'] as const;

describe('[#46271] a sharing rule within the record\'s company', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;

  const asAdmin = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<any> => {
    const res = await stack.apiAs(admin, method, path, body);
    const answer = await res.json().catch(() => ({})) as any;
    expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
    // Who gains access after a unit moved gains it in a queued pass.
    while (ruleRegrantQueue.pending > 0) await ruleRegrantQueue.whenIdle();
    return answer;
  };
  const create = async (object: string, company?: string | null): Promise<string> => {
    const res = await stack.apiAs(token.zora, 'POST', `/data/${object}`, {
      name: `${object} of ${company ?? 'its owner'}`, stage: 'open', ...(company ? { owning_company_id: company } : {}),
    });
    const answer = await res.json() as any;
    expect(res.status, JSON.stringify(answer)).toBe(201);
    return String(answer.data?.id ?? answer.record?.id ?? answer.id);
  };

  /** Which of the three reach the record, asked by list, by id and by an edit; the three doors must agree. */
  const whoReaches = async (object: string, id: string): Promise<string[]> => {
    const reached: string[] = [];
    for (const who of HOLDERS) {
      const list = await (await stack.apiAs(token[who], 'GET', `/data/${object}`)).json() as any;
      const rows = (list.records ?? list.data?.records ?? list.data) as Array<{ id: string }>;
      expect(Array.isArray(rows), JSON.stringify(list)).toBe(true);
      const listed = rows.some((row) => row.id === id);
      const opened = (await stack.apiAs(token[who], 'GET', `/data/${object}/${id}`)).status;
      const edited = (await stack.apiAs(token[who], 'PATCH', `/data/${object}/${id}`, { name: `seen by ${who}` })).status;
      const doors = { listed, opened: opened === 200, edited: edited === 200 };
      expect(doors, `${who} on ${object}: opened ${opened}, edited ${edited}`).toEqual({ listed, opened: listed, edited: listed });
      if (!listed) expect([opened, edited].every((status) => status === 403 || status === 404), `${opened} ${edited}`).toBe(true);
      if (listed) reached.push(who);
    }
    return reached;
  };
  const move = async (object: string, id: string, companyId: string) => {
    const res = await stack.apiAs(token.zora, 'POST', `/data/${object}/move-company`, { ids: [id], companyId });
    expect(await res.json()).toMatchObject({ data: { updated: 1, failed: 0 } });
  };

  let early: string;
  beforeAll(async () => {
    // On a build that lets an organization have one company only, the fixture asks for several.
    const options: BootOptions & { companies?: 'any-number' } = {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name,
      }),
    };
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], options);
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const who of PEOPLE) {
      const email = `wco-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
    }
    organization = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId())!;
    const unit = (id: string, kind: string, parent: string | null) => ql.insert('sys_business_unit', {
      id, name: id, kind, parent_business_unit_id: parent, organization_id: organization, active: true,
    }, SYS);
    await unit('wco_group', 'division', null);
    await unit('wco_east', 'division', 'wco_group');
    await unit('wco_east_sales', 'department', 'wco_east');
    await unit('wco_south', 'division', 'wco_group');
    // Somebody names, and moves to, only a company they reach: Zora belongs to both.
    for (const [at, primary] of [['wco_east', true], ['wco_south', false]] as const) {
      await ql.insert('sys_business_unit_member', {
        user_id: userId.zora, business_unit_id: at, is_primary: primary, organization_id: organization,
      }, SYS);
    }
    for (const [who, at] of [['anna', 'wco_east_sales'], ['bill', 'wco_south'], ['chen', 'wco_group']] as const) {
      await ql.insert('sys_user_position', {
        id: `wco_post_${who}`, user_id: userId[who], position: POSITION, business_unit_id: at, organization_id: organization,
      }, SYS);
    }
    early = await create(DEAL);
  }, 180_000);
  afterAll(async () => { await stack?.stop?.(); });

  it('with no company and with one, every holder has the record; the second company narrows it at once', async () => {
    expect(await whoReaches(DEAL, early)).toEqual([...HOLDERS]);
    await asAdmin('PATCH', '/data/sys_business_unit/wco_east', { kind: 'company' });
    expect(await whoReaches(DEAL, early)).toEqual([...HOLDERS]);
    const eastern = await create(DEAL);
    expect((await ql.findOne(DEAL, { where: { id: eastern }, ...SYS })).owning_company_id).toBe('wco_east');
    expect(await whoReaches(DEAL, eastern)).toEqual([...HOLDERS]);

    await asAdmin('PATCH', '/data/sys_business_unit/wco_south', { kind: 'company' });
    expect(await whoReaches(DEAL, eastern)).toEqual(['anna', 'chen']);
    // Made before there was a company, so marked with none: the top of the group alone.
    expect(await whoReaches(DEAL, early)).toEqual(['chen']);
  });

  it('a record of East is refused to the holder at South, and one of South to the holder at East; a rule without the option refuses neither', async () => {
    expect(await whoReaches(DEAL, await create(DEAL, 'wco_east'))).toEqual(['anna', 'chen']);
    expect(await whoReaches(DEAL, await create(DEAL, 'wco_south'))).toEqual(['bill', 'chen']);
    expect(await whoReaches(NOTE, await create(NOTE, 'wco_east'))).toEqual([...HOLDERS]);
    expect(await whoReaches(NOTE, await create(NOTE, 'wco_south'))).toEqual([...HOLDERS]);
  });

  it('the access goes along when the record moves to the other company', async () => {
    const deal = await create(DEAL, 'wco_east');
    await move(DEAL, deal, 'wco_south');
    expect(await whoReaches(DEAL, deal)).toEqual(['bill', 'chen']);
  });

  it('and when a post ends, or the unit it is held at moves', async () => {
    const eastern = await create(DEAL, 'wco_east');
    const southern = await create(DEAL, 'wco_south');
    await asAdmin('PATCH', '/data/sys_business_unit/wco_east_sales', { parent_business_unit_id: 'wco_south' });
    expect(await whoReaches(DEAL, eastern)).toEqual(['chen']);
    expect(await whoReaches(DEAL, southern)).toEqual(['anna', 'bill', 'chen']);
    await asAdmin('PATCH', '/data/sys_business_unit/wco_east_sales', { parent_business_unit_id: 'wco_east' });
    expect(await whoReaches(DEAL, eastern)).toEqual(['anna', 'chen']);

    await asAdmin('PATCH', '/data/sys_user_position/wco_post_anna', { valid_until: '2020-01-01T00:00:00Z' });
    expect(await whoReaches(DEAL, eastern)).toEqual(['chen']);
    await asAdmin('PATCH', '/data/sys_user_position/wco_post_anna', { valid_until: null });
    expect(await whoReaches(DEAL, eastern)).toEqual(['anna', 'chen']);
  });

  it('the head of the group keeps East\'s record when East is a department on its own and another company is added', async () => {
    const eastern = await create(DEAL, 'wco_east');
    await asAdmin('PATCH', '/data/sys_business_unit/wco_east', { kind: 'department', parent_business_unit_id: null });
    expect(await whoReaches(DEAL, eastern)).toEqual([...HOLDERS]);
    await asAdmin('POST', '/data/sys_business_unit', {
      name: 'West', kind: 'company', parent_business_unit_id: 'wco_group', organization_id: organization, active: true,
    });
    expect(await whoReaches(DEAL, eastern)).toEqual(['chen']);
    await asAdmin('PATCH', '/data/sys_business_unit/wco_east', { kind: 'company', parent_business_unit_id: 'wco_group' });
    expect(await whoReaches(DEAL, eastern)).toEqual(['anna', 'chen']);
  });

  it('an administrator\'s own rule does the same, and is refused beside another recipient at both doors', async () => {
    const eastern = await create(OFFER, 'wco_east');
    expect(await whoReaches(OFFER, eastern)).toEqual([]);
    const made = await asAdmin('POST', '/sharing/rules', {
      name: 'wco_offers', label: 'Offers', object: OFFER, criteria: { stage: 'open' }, accessLevel: 'edit',
      recipientType: 'position', recipientId: POSITION, withinRecordCompany: true,
    });
    expect(made).toMatchObject({ within_record_company: true });
    expect(await whoReaches(OFFER, eastern)).toEqual(['anna', 'chen']);
    expect(await whoReaches(OFFER, await create(OFFER, 'wco_south'))).toEqual(['bill', 'chen']);
    await asAdmin('PATCH', `/data/sys_sharing_rule/${made.id}`, { within_record_company: false });
    expect(await whoReaches(OFFER, eastern)).toEqual([...HOLDERS]);

    const elsewhere = { name: 'wco_refused', label: 'Refused', access_level: 'read' };
    const route = await stack.apiAs(admin, 'POST', '/sharing/rules', {
      ...elsewhere, object: OFFER, criteria: { stage: 'open' }, recipientType: 'business_unit', recipientId: 'wco_east', withinRecordCompany: true,
    });
    const said = await route.json() as any;
    expect([route.status, said.code], JSON.stringify(said)).toEqual([400, 'VALIDATION_FAILED']);
    const table = await stack.apiAs(admin, 'POST', '/data/sys_sharing_rule', {
      ...elsewhere, object_name: OFFER, criteria_json: '{"stage":"open"}', recipient_type: 'business_unit', recipient_id: 'wco_east',
      within_record_company: true,
    });
    const refused = await table.json() as any;
    expect([table.status, refused.code], JSON.stringify(refused)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await ql.find('sys_sharing_rule', { where: { name: 'wco_refused' }, ...SYS })).toEqual([]);
  });

  // The console writes these copies: `cloneRecordOf` in `ui/packages/app-shell/src/views/metadata-admin/sharing-rule-catalog.ts`,
  // whose own test pins that the record carries the option.
  it('a copy of a declared rule keeps the records of East from the holder at South, by the record the console\'s Clone writes and by its New form', async () => {
    const eastern = await create(DEAL, 'wco_east');
    const southern = await create(DEAL, 'wco_south');
    const read = async (path: string) => {
      const res = await stack.apiAs(admin, 'GET', path);
      const answer = await res.json() as any;
      return { status: res.status, body: answer?.data ?? answer };
    };
    // What the console reads the option from: the served rule, and the declaration when none is served.
    const served = (await read('/sharing/rules/wco_deals_within')).body;
    expect(served).toMatchObject({ recipient_type: 'position', recipient_id: POSITION, within_record_company: true });
    const { body: listed } = await read('/meta/sharing_rule');
    const declared = ((listed.items ?? listed) as any[]).find((item) => item.name === 'wco_deals_within');
    expect(declared.sharedWith).toMatchObject({ type: 'position', value: POSITION, withinRecordCompany: true });

    const door = '/security/_activation/sharing_rule/wco_deals_within';
    await asAdmin('POST', door, { enabled: false });
    try {
      expect((await read('/sharing/rules/wco_deals_within')).status).toBe(404);
      expect(await whoReaches(DEAL, eastern)).toEqual([]);
      const copy = {
        name: 'wco_deals_copy', label: 'Deals (copy)', object_name: served.object_name, criteria_json: JSON.stringify(served.criteria),
        recipient_type: served.recipient_type, recipient_id: served.recipient_id, access_level: served.access_level,
      };
      const reachedBy = async (option: Record<string, unknown>) => {
        const made = await asAdmin('POST', '/data/sys_sharing_rule', { ...copy, ...option });
        const id = made.data?.id ?? made.record?.id ?? made.id;
        const reached = [await whoReaches(DEAL, eastern), await whoReaches(DEAL, southern)];
        await asAdmin('DELETE', `/data/sys_sharing_rule/${id}`);
        return reached;
      };
      expect(await reachedBy({ within_record_company: true })).toEqual([['anna', 'chen'], ['bill', 'chen']]);
      // The New form takes its values from the page's address, so the option arrives as text.
      expect(await reachedBy({ within_record_company: 'true' })).toEqual([['anna', 'chen'], ['bill', 'chen']]);
      // What a copy that lost the option does.
      expect(await reachedBy({})).toEqual([[...HOLDERS], [...HOLDERS]]);
    } finally {
      await asAdmin('POST', door, { enabled: true });
    }
  });

  it('a value that is not a boolean is refused before anything is written, and a rule that has the option keeps it', async () => {
    const eastern = await create(OFFER, 'wco_east');
    const save = async (name: string, option: Record<string, unknown>) => {
      const res = await stack.apiAs(admin, 'POST', '/sharing/rules', {
        name, label: name, object: OFFER, criteria: { stage: 'open' }, accessLevel: 'edit',
        recipientType: 'position', recipientId: POSITION, ...option,
      });
      return [res.status, (await res.json() as { code?: string }).code];
    };
    const stored = (name: string) => ql.find('sys_sharing_rule', { where: { name }, ...SYS });
    // The rule of the case before shares with every holder: only what is made here may reach anybody.
    await asAdmin('DELETE', '/sharing/rules/wco_offers');
    expect(await whoReaches(OFFER, eastern)).toEqual([]);

    const attempts = ['withinRecordCompany', 'within_record_company']
      .flatMap((spelling) => ['true', 1, 'yes', 0, null].map((value) => ({ [spelling]: value })));
    const refusals = attempts.map((option) => [option, 400, 'VALIDATION_FAILED']);
    const answers = async (name: string) => {
      const all: unknown[] = [];
      for (const option of attempts) all.push([option, ...await save(name, option)]);
      return all;
    };
    expect(await answers('wco_wrong')).toEqual(refusals);
    expect(await stored('wco_wrong')).toEqual([]);
    expect(await whoReaches(OFFER, eastern)).toEqual([]);

    expect(await save('wco_kept', { withinRecordCompany: true })).toEqual([201, undefined]);
    const before = await stored('wco_kept');
    expect(await answers('wco_kept')).toEqual(refusals);
    expect(await stored('wco_kept')).toEqual(before);
    expect(await whoReaches(OFFER, eastern)).toEqual(['anna', 'chen']);
  });

  it('beside a default visibility that says own company, each opens what it opens alone and nothing more', async () => {
    // Dana belongs to East and Emil to South, with no position. Fay belongs to South and holds the position at East.
    const people: Record<string, string> = { anna: token.anna, bill: token.bill, chen: token.chen };
    for (const [who, at] of [['dana', 'wco_east'], ['emil', 'wco_south'], ['fay', 'wco_south']] as const) {
      const email = `wco-${who}@verify.test`;
      people[who] = await stack.signUp(email);
      const user_id = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
      await ql.insert('sys_business_unit_member', { user_id, business_unit_id: at, is_primary: true, organization_id: organization }, SYS);
      if (who === 'fay') {
        await ql.insert('sys_user_position', { user_id, position: POSITION, business_unit_id: 'wco_east', organization_id: organization }, SYS);
      }
    }
    type Right = 'read' | 'edit';
    /** Who may read the record and who may edit it too, asked by list, by id and by an edit. Nobody else is in it. */
    const rights = async (object: string, id: string): Promise<Record<string, Right>> => {
      const answer: Record<string, Right> = {};
      for (const [who, bearer] of Object.entries(people)) {
        const list = await (await stack.apiAs(bearer, 'GET', `/data/${object}`)).json() as any;
        const listed = ((list.records ?? list.data?.records ?? list.data) as Array<{ id: string }>).some((row) => row.id === id);
        const opened = (await stack.apiAs(bearer, 'GET', `/data/${object}/${id}`)).status;
        const edited = (await stack.apiAs(bearer, 'PATCH', `/data/${object}/${id}`, { name: `seen by ${who}` })).status;
        expect([opened, edited === 200 || edited === 403 || edited === 404], `${who} on ${object}: edited ${edited}`)
          .toEqual([listed ? 200 : 404, true]);
        if (edited === 200) expect(listed, `${who} edits ${object} and does not see it`).toBe(true);
        if (listed) answer[who] = edited === 200 ? 'edit' : 'read';
      }
      return answer;
    };
    /** The same record on the object with the default alone, with the rule alone and with both. */
    const answers = async (ids: Record<string, string>) => ({
      byDefault: await rights(STOCK, ids[STOCK]!), byRule: await rights(DEAL, ids[DEAL]!), both: await rights(SALE, ids[SALE]!),
    });
    const of = async (company: string) => {
      const ids: Record<string, string> = {};
      for (const object of [STOCK, DEAL, SALE]) ids[object] = await create(object, company);
      return ids;
    };
    const EASTERN = {
      byDefault: { dana: 'read' }, byRule: { anna: 'edit', chen: 'edit', fay: 'edit' },
      both: { anna: 'edit', chen: 'edit', dana: 'read', fay: 'edit' },
    };
    const SOUTHERN = {
      byDefault: { emil: 'read', fay: 'read' }, byRule: { bill: 'edit', chen: 'edit' },
      both: { bill: 'edit', chen: 'edit', emil: 'read', fay: 'read' },
    };
    const eastern = await of('wco_east');
    expect(await answers(eastern)).toEqual(EASTERN);
    expect(await answers(await of('wco_south'))).toEqual(SOUTHERN);

    // Both follow the record to the other company.
    for (const [object, id] of Object.entries(eastern)) await move(object, id, 'wco_south');
    expect(await answers(eastern)).toEqual(SOUTHERN);

    // Marked with no company: the default opens nothing, the rule gives it to the top of the group.
    for (const [object, id] of Object.entries(eastern)) await ql.update(object, { id, owning_company_id: null }, SYS);
    expect(await answers(eastern)).toEqual({ byDefault: {}, byRule: { chen: 'edit' }, both: { chen: 'edit' } });
  });
});
