// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47971] "Why can this person open this record" is answered with its one
// reason in an organization with one company, and to a person who asks about
// themselves: over HTTP on a real boot.
//
//   East (the only company)   Zhang, who owns the records
//   └─ Sales                  Uma (scope `unit`, held in East)
//   Li has a share by hand, Ola a sharing rule, Kim a queue, Ann an approval;
//   Vera has View All and Modify All, Otto the scope `org`, Cora the scope
//   `company`, and Nick nothing. Pia has a sharing rule the app ships.
//
// The reports of an allowed record are recorded in
// `explain-says-why-47971.recorded.json`, held equal to the answers here, for
// the Console's dialog to draw. What the companies add with two of them is
// `explain-names-company-44101.dogfood.test.ts`.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema, type ExplainDecision } from '@objectstack/spec/security';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';

const RECORDED_AT = resolve(dirname(fileURLToPath(import.meta.url)), 'explain-says-why-47971.recorded.json');

const SYS = { context: { isSystem: true } } as const;
const [OFFER, DEAL, NEWS, OPEN, PLAN, SHARED_PLAN, LINE, CLAIM, RULED, RULED_PLAN] =
  ['esw_offer', 'esw_deal', 'esw_news', 'esw_open', 'esw_plan', 'esw_shared_plan', 'esw_line', 'esw_claim', 'esw_ruled', 'esw_ruled_plan'] as const;
const EVERY_OBJECT = [OFFER, DEAL, NEWS, OPEN, PLAN, SHARED_PLAN, LINE, CLAIM, RULED, RULED_PLAN];
const name = Field.text({ label: 'Name', required: true });
const object = (id: string, sharingModel: string, fields: Record<string, unknown> = {}) =>
  ObjectSchema.create({ name: id, label: id, sharingModel, fields: { name, ...fields } } as never);
const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const set = (id: string, on: Record<string, Record<string, unknown>>, more: Record<string, unknown> = {}) =>
  PermissionSetSchema.parse({ name: id, label: id, objects: on, ...more });
const baseline = set('esw_baseline', Object.fromEntries(EVERY_OBJECT.map((id) => [id, all])), {
  rowLevelSecurity: [RULED, RULED_PLAN].map((id) => ({ name: `${id}_rows`, object: id, operation: 'all', using: "name == 'ruled' || name == 'ruled plan'" })),
});
const viewer = set('esw_viewer', { [DEAL]: { ...all, viewAllRecords: true, modifyAllRecords: true } });
const scoped = (scope: string) => set(`esw_${scope}`, { [DEAL]: { ...all, readScope: scope, writeScope: scope } });
const [everyRecord, company, unit] = [scoped('org'), scoped('company'), scoped('unit')];

const flow = defineFlow({
  name: `${CLAIM}_flow`, label: 'Claim approval', description: 'One approval step on each new claim.', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: CLAIM, triggerType: 'record-after-create' } },
    { id: 'step', type: 'approval', label: 'Step', config: { approvers: [{ type: 'user', value: 'esw-ann@verify.test' }], behavior: 'first_response', lockRecord: false } },
    { id: 'done', type: 'end', label: 'Done' },
  ],
  edges: [{ id: 'a', source: 'start', target: 'step' }, { id: 'b', source: 'step', target: 'done', label: 'approve' }, { id: 'c', source: 'step', target: 'done', label: 'reject' }],
});

const app = defineStack({
  manifest: { id: 'com.dogfood.explain-says-why', namespace: 'esw', version: '0.0.0', type: 'app', name: 'Explain says why' },
  requires: ['automation', 'triggers'],
  objects: [
    object(OFFER, 'private'), object(DEAL, 'private'), object(NEWS, 'public_read'), object(OPEN, 'public_read_write'), object(PLAN, 'company_read'),
    object(SHARED_PLAN, 'public_read_company_write'), object(CLAIM, 'private'), object(RULED, 'public_read_write'), object(RULED_PLAN, 'company_read_write'),
    object(LINE, 'controlled_by_parent', { deal: Field.masterDetail(DEAL, { label: 'Deal', required: true }) }),
  ],
  permissions: [company, unit],
  positions: [
    { name: 'esw_company_post', label: 'Company post', permissionSets: [company.name] },
    { name: 'esw_unit_post', label: 'Unit post', permissionSets: [unit.name] },
    { name: 'esw_offer_post', label: 'Offer post' },
  ],
  sharingRules: [{
    name: 'esw_app_rule', label: 'Offers to the desk', object: OFFER, type: 'criteria', condition: "record.name == 'offer'",
    sharedWith: { type: 'position', value: 'esw_offer_post' }, accessLevel: 'read',
  }],
  i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'] },
  translations: [{ 'zh-CN': { sharingRules: { esw_app_rule: { label: '报价给前台' } } } }],
  flows: [flow],
} as never);

const PEOPLE = ['zhang', 'li', 'ola', 'kim', 'ann', 'vera', 'otto', 'cora', 'uma', 'nick', 'pia'] as const;
type Person = (typeof PEOPLE)[number];
type Kind = [visible: boolean, reason: ExplainDecision['reason']];

describe('[#47971] the explain report says why, with one company', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  const token = {} as Record<Person, string>;
  const id = {} as Record<Person, string>;
  /** Each record by its name: its object and its id. */
  const record: Record<string, { object: string; id: string }> = {};

  const explain = async (asker: string, body: Record<string, unknown>): Promise<ExplainDecision> => {
    const res = await stack.apiAs(asker, 'POST', '/security/explain', body);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const said = JSON.parse(text);
    return said.data ?? said;
  };
  const question = (operation: string, of: string) => ({ object: record[of]!.object, operation, recordId: record[of]!.id });
  const about = (who: Person, operation: string, of: string) => explain(admin, { ...question(operation, of), userId: id[who] });
  const answer = ({ record: verdict, reason }: ExplainDecision): Kind => [verdict!.visible, reason];
  const create = async (of: string, on: string, more: Record<string, unknown> = {}) => {
    const res = await stack.apiAs(token.zhang, 'POST', `/data/${on}`, { name: of, ...more });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    const made = JSON.parse(text).data ?? JSON.parse(text);
    record[of] = { object: on, id: String(made.id ?? made.record.id) };
  };
  const insert = (into: string, row: Record<string, unknown>) => ql.insert(into, { organization_id: organization, ...row }, SYS);

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, viewer, everyRecord], fallbackPermissionSet: baseline.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    for (const who of PEOPLE) {
      token[who] = await stack.signUp(`esw-${who}@verify.test`);
      id[who] = String((await ql.findOne('sys_user', { where: { email: `esw-${who}@verify.test` }, ...SYS })).id);
    }
    organization = String((await ql.find('sys_organization', { limit: 1, ...SYS }))[0].id);
    await insert('sys_business_unit', { id: 'esw_east', name: 'East', kind: 'company', active: true });
    await insert('sys_business_unit', { id: 'esw_sales', name: 'Sales', kind: 'department', active: true, parent_business_unit_id: 'esw_east' });
    for (const who of ['zhang', 'li'] as const) await insert('sys_business_unit_member', { user_id: id[who], business_unit_id: 'esw_east', is_primary: true });
    await insert('sys_user_position', { user_id: id.cora, position: 'esw_company_post', business_unit_id: 'esw_sales' });
    await insert('sys_user_position', { user_id: id.uma, position: 'esw_unit_post', business_unit_id: 'esw_east' });
    await ql.insert('sys_user_permission_set', { user_id: id.vera, permission_set: viewer.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: id.otto, permission_set: everyRecord.name }, SYS);

    await insert('sys_user_position', { user_id: id.pia, position: 'esw_offer_post' });
    await create('offer', OFFER);
    await create('deal', DEAL);
    await create('queued', DEAL);
    await create('news', NEWS);
    await create('open', OPEN);
    await create('plan', PLAN);
    await create('shared plan', SHARED_PLAN);
    await create('claim', CLAIM);
    await create('ruled', RULED);
    await create('ruled plan', RULED_PLAN);
    await create('line', LINE, { deal: record.deal!.id });

    await insert('sys_record_share', { object_name: DEAL, record_id: record.deal!.id, recipient_type: 'user', recipient_id: id.li, access_level: 'edit', source: 'manual' });
    await insert('sys_sharing_rule', {
      id: 'esw_rule', name: 'esw_rule', label: 'Deals to Ola', object_name: DEAL, active: true,
      recipient_type: 'user', recipient_id: id.ola, access_level: 'edit', criteria_json: JSON.stringify({ name: 'deal' }),
    });
    await insert('sys_queue', { name: 'esw_queue', label: 'Deals' });
    await insert('sys_queue_member', { queue: 'esw_queue', recipient_type: 'user', recipient_id: id.kim });
    await ql.update(DEAL, { id: record.queued!.id, owner_id: null, queue: 'esw_queue' }, SYS);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  const RULE = { name: 'esw_rule', label: 'Deals to Ola' };
  const ALLOWED: Array<[Person, string, ExplainDecision['reason']]> = [
    ['zhang', 'deal', { kind: 'owner' }],
    ['li', 'deal', { kind: 'share' }],
    ['ola', 'deal', { kind: 'sharing_rule', rule: RULE }],
    ['kim', 'queued', { kind: 'queue' }],
    ['vera', 'deal', { kind: 'view_all', permissionSets: [viewer.name] }],
    ['otto', 'deal', { kind: 'scope', scope: 'org', permissionSets: [everyRecord.name] }],
    ['cora', 'deal', { kind: 'scope', scope: 'company', permissionSets: [company.name] }],
    ['uma', 'deal', { kind: 'scope', scope: 'unit', permissionSets: [unit.name] }],
    ['zhang', 'line', { kind: 'parent' }],
  ];

  it('⭐ each way to a record gives its kind, for a read and for an update', async () => {
    for (const operation of ['read', 'update']) for (const [who, of, reason] of ALLOWED) {
      expect(answer(await about(who, operation, of)), `${who} ${operation} ${of}`).toEqual([true, reason]);
    }
    // Ways that open a read alone.
    expect(answer(await about('ann', 'read', 'claim'))).toEqual([true, { kind: 'approval' }]);
    expect(answer(await about('nick', 'read', 'news'))).toEqual([true, { kind: 'default_everyone' }]);
    // With one company the default "own company" opens the record to everyone.
    expect(answer(await about('nick', 'read', 'plan'))).toEqual([true, { kind: 'default_everyone' }]);
    for (const [operation, of] of [['update', 'open'], ['read', 'shared plan'], ['update', 'shared plan']] as const) {
      expect(answer(await about('nick', operation, of)), `${operation} ${of}`).toEqual([true, { kind: 'default_everyone' }]);
    }
  }, 120_000);

  it('⭐ where a row rule narrows the default, "by default" is not the reason', async () => {
    for (const [operation, of] of [['read', 'ruled'], ['update', 'ruled'], ['read', 'ruled plan']] as const) {
      const report = await about('nick', operation, of);
      expect(report.record!.visible, `${operation} ${of}`).toBe(true);
      expect(report, `${operation} ${of}`).not.toHaveProperty('reason');
      expect(answer(await about('zhang', operation, of)), `${operation} ${of}`).toEqual([true, { kind: 'owner' }]);
    }
    // A row rule does not narrow an update the default visibility of this model lets in.
    expect(answer(await about('nick', 'update', 'ruled plan'))).toEqual([true, { kind: 'default_everyone' }]);
    // The platform's own objects are narrowed the same way.
    const own = await explain(token.nick, { object: 'sys_user', operation: 'read', recordId: id.nick });
    expect(own.record).toMatchObject({ visible: true, decidedBy: 'rls' });
    expect(own).not.toHaveProperty('reason');
  });

  it('a refusal says that nothing opens the record', async () => {
    for (const operation of ['read', 'update']) expect(answer(await about('nick', operation, 'deal')), operation).toEqual([false, { kind: 'none' }]);
    expect(answer(await about('ann', 'update', 'claim'))).toEqual([false, { kind: 'none' }]);
  });

  it('⭐ a person who asks about themselves is told the same, and no company', async () => {
    for (const [who, of, reason] of ALLOWED) for (const named of [{}, { userId: id[who] }]) {
      const report = await explain(token[who], { ...question('read', of), ...named });
      // The rule's label takes a person who may read the rule.
      expect(answer(report), `${who} on ${of}`).toEqual([true, who === 'ola' ? { kind: 'sharing_rule', rule: { name: RULE.name } } : reason]);
      expect(report).not.toHaveProperty('companies');
    }
  });

  it('⭐ a rule the app ships is named to those who see it in the list of rules, in their language', async () => {
    // It has no row: the list of rules reads it from the registry.
    expect(await ql.find('sys_sharing_rule', { where: { name: 'esw_app_rule' }, ...SYS })).toEqual([]);
    for (const [locale, label] of [['en', 'Offers to the desk'], ['zh-CN', '报价给前台']] as const) {
      const ask = async (asker: string, method: string, path: string, body?: unknown) => {
        const res = await stack.api(path, {
          method, headers: { authorization: `Bearer ${asker}`, 'content-type': 'application/json', 'accept-language': locale },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, said: await res.json() as any };
      };
      const explained = async (asker: string) => {
        const { said } = await ask(asker, 'POST', '/security/explain', { ...question('read', 'offer'), userId: id.pia });
        return answer(said.data ?? said);
      };
      // The same administrator reads the same name in Setup's list of the rules apps ship.
      const { said: served } = await ask(admin, 'GET', '/meta/sharing_rule/esw_app_rule');
      expect((served.item ?? served.data ?? served).label, locale).toBe(label);
      expect(await explained(admin), locale).toEqual([true, { kind: 'sharing_rule', rule: { name: 'esw_app_rule', label } }]);
      // Pia opens the record by the rule, and the list of rules refuses Pia.
      expect((await ask(token.pia, 'GET', '/sharing/rules')).status).toBe(403);
      expect(await explained(token.pia), locale).toEqual([true, { kind: 'sharing_rule', rule: { name: 'esw_app_rule' } }]);
    }
  });

  it('⭐ says nothing of a record the asker cannot read, in a batch, and of no record', async () => {
    const missing = await explain(token.nick, { ...question('read', 'deal'), recordId: 'no_such_record' });
    for (const operation of ['read', 'update']) expect(await explain(token.nick, question(operation, 'deal')), operation).not.toHaveProperty('reason');
    expect(missing).not.toHaveProperty('reason');
    const { recordId, ...rest } = question('read', 'deal');
    expect(await explain(admin, { ...rest, userId: id.zhang, recordIds: [recordId] })).not.toHaveProperty('reason');
    expect(await explain(admin, { ...rest, userId: id.zhang })).not.toHaveProperty('reason');
  });

  it('⭐ the recorded reports, for the Console to draw, are the ones answered here', async () => {
    const recorded: Record<string, unknown> = {};
    for (const [who, of] of [...ALLOWED, ['ann', 'claim'], ['nick', 'news'], ['nick', 'deal']] as Array<[Person, string]>) {
      // The dialog reads structured fields only: the English prose, the per-layer trace and the field story stay out.
      const { readFilter: _filter, ...report } = await about(who, 'read', of);
      const kept = { ...report, layers: report.layers.map(({ detail: _detail, record: _trace, fieldChannels: _fields, ...layer }) => ({ ...layer, detail: '' })) };
      let text = JSON.stringify(kept);
      for (const [person, userId] of Object.entries(id)) text = text.replaceAll(userId, `u_${person}`);
      for (const [label, made] of Object.entries(record)) text = text.replaceAll(made.id, label);
      recorded[`${who} read ${of}`] = JSON.parse(text);
    }
    expect(recorded).toEqual(JSON.parse(readFileSync(RECORDED_AT, 'utf8')));
  }, 120_000);
});
