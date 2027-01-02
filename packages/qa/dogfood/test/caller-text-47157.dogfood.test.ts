// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #47157: a declared text a hook or an action only SHOWS (`locale: 'caller'`)
// is in the language of the person who asked, over the real REST doors:
//
//   - an action's answer, a value an `afterFind` hook puts on a record, and the
//     list export, in both directions, beside an unmarked text that stays in the
//     organization's language and a refusal that was always the caller's;
//   - a caller whose language has no translation gets the declared sentence in
//     every part of one answer: the refusal, the outcome frame and its hole;
//   - a request that names no language (#47175: the setting when somebody set
//     one, a stored row or the environment's variable, else the app's default,
//     else English), and a write nobody asked for;
//   - what a run somebody else continues answers them (#47181): an approval, and
//     the next screen of a wizard.
//
// The organization's language is zh-CN, from the app's `i18n.defaultLocale`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const mail = (who: string) => `${who}@caller-text.test`;
const ORDER = 'lx_order';
const LOG = 'lx_log';
const text = (label: string) => Field.text({ label });
const TEXTS = {
  shown: { message: '{{ amount }} overdue.', params: ['amount'], locale: 'caller' as const },
  stored: { message: '{{ amount }} overdue.', params: ['amount'] },
};
const REFUSALS = { STOPPED: { message: 'Already confirmed.' } };
const ASK = "const a = { amount: '60' }; const shown = await ctx.text('shown', a); const stored = await ctx.text('stored', a);";
const REFUSE = "throw Object.assign(new Error('stopped'), { code: 'STOPPED' });";
const js = (source: string) => ({ language: 'js' as const, source, capabilities: [] });
const said = (message: string, refused: string) => ({
  texts: { shown: { message }, stored: { message } }, refusals: { STOPPED: { message: refused } },
});
const ZH = '逾期 60。';
const EN = '60 overdue.';

const cel = (source: string) => ({ dialect: 'cel', source });
/** A person starts the first, which opens one approval per order; the step after it writes a log line, whose hook asks for its texts. */
const FLOWS = [
  {
    name: 'lx_follow', label: 'Follow', description: 'Opens one approval for each order.', type: 'screen', status: 'active', runAs: 'system',
    variables: [{ name: 'orders', type: 'list', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'each', type: 'map', label: 'Each order', config: { collection: cel('vars.orders'), iteratorVariable: 'item', flowName: 'lx_review', itemObject: ORDER } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'each' }, { id: 'e2', source: 'each', target: 'end' }],
  },
  {
    name: 'lx_review', label: 'Review', description: 'Asks for an approval, then writes a log line.', type: 'autolaunched', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: mail('approver') }], behavior: 'first_response', lockRecord: false } },
      { id: 'land', type: 'create_record', label: 'Land', config: { objectName: LOG, fields: { name: cel('record.name') } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' }, { id: 'e2', source: 'review', target: 'land', label: 'approve' },
      { id: 'e3', source: 'review', target: 'end', label: 'reject' }, { id: 'e4', source: 'land', target: 'end' },
    ],
  },
  {
    name: 'lx_wizard', label: 'Wizard', description: 'Two screens, then a log line the hook refuses.', type: 'screen', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'one', type: 'screen', label: 'One', config: { title: 'First step', waitForInput: true } },
      { id: 'two', type: 'screen', label: 'Two', config: { title: 'Second step', waitForInput: true } },
      { id: 'land', type: 'create_record', label: 'Land', config: { objectName: LOG, fields: { name: 'stop' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [['start', 'one'], ['one', 'two'], ['two', 'land'], ['land', 'end']].map(([source, target]) => ({ id: `${source}_${target}`, source, target })),
  },
].map((flow) => defineFlow(flow as never));

const app = defineStack({
  manifest: { id: 'com.dogfood.caller-text', namespace: 'lx', version: '0.0.0', type: 'app', name: 'Caller Text Fixture', description: 'Sentences an action and a hook show.' },
  requires: ['automation'],
  i18n: { defaultLocale: 'zh-CN', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en' },
  objects: [
    ObjectSchema.create({
      name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'public_read_write',
      fields: { name: text('Name'), shown: text('Shown'), stored: text('Stored') },
      actions: [
        {
          name: 'lx_look', label: 'Look', type: 'script', locations: ['record_page'], texts: TEXTS, refusals: REFUSALS,
          outcomeMessages: { late: 'Late in paying: {{ result.shown }}' },
          body: js(`${ASK} if (ctx.input.stop) ${REFUSE} return { ok: true, outcome: 'late', shown, stored };`),
          params: [{ name: 'stop', label: 'Stop', type: 'boolean' }],
        },
      ],
    } as never),
    ObjectSchema.create({ name: LOG, label: 'Log', pluralLabel: 'Logs', sharingModel: 'public_read_write', fields: { name: text('Name'), shown: text('Shown'), locale: text('Locale') } } as never),
  ],
  hooks: [
    {
      name: 'lx_order_banner', object: ORDER, events: ['afterFind'], texts: TEXTS,
      body: js(`${ASK} for (const row of Array.isArray(ctx.result) ? ctx.result : [ctx.result]) if (row) { row.shown = shown; row.stored = stored; }`),
    },
    {
      name: 'lx_log_guard', object: LOG, events: ['beforeInsert'], texts: TEXTS, refusals: REFUSALS,
      body: js(`${ASK} if (ctx.input.name === 'stop') ${REFUSE} ctx.input.shown = shown; ctx.input.locale = String(ctx.session && ctx.session.locale);`),
    },
  ],
  flows: FLOWS,
  translations: [{
    'zh-CN': {
      hooks: { lx_order_banner: { texts: said('逾期 {{ amount }}。', '').texts }, lx_log_guard: said('逾期 {{ amount }}。', '已经确认。') },
      flows: { lx_wizard: { screens: { one: { title: '第一步' }, two: { title: '第二步' } } } },
      objects: { [ORDER]: { label: '订单', _actions: { lx_look: { ...said('逾期 {{ amount }}。', '已经确认。'), outcomeMessages: { late: '付款已迟：{{ result.shown }}' } } } } },
    },
  }],
} as never);

const member = PermissionSetSchema.parse({
  name: 'lx_member', label: 'Member',
  objects: Object.fromEntries([ORDER, LOG].map((n) => [n, { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true }])),
});

describe('#47157: a text marked for the caller is shown in the language of the person who asked', () => {
  let stack: VerifyStack;
  let ql: any;
  const people: Record<string, string> = {};
  let order = '';
  const call = async (who: string, locale: string | undefined, method: string, path: string, body?: unknown) => {
    const res = await stack.api(path, {
      method,
      headers: { Authorization: `Bearer ${people[who]}`, 'Content-Type': 'application/json', ...(locale ? { 'Accept-Language': locale } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await res.text();
    let json: any; try { json = JSON.parse(raw); } catch { json = undefined; }
    return { status: res.status, raw, json };
  };

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, member] }),
      extraPlugins: [new ApprovalsServicePlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const who of ['starter', 'approver']) {
      people[who] = await stack.signUp(mail(who));
      const user = await ql.findOne('sys_user', { where: { email: mail(who) }, ...SYS });
      await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: member.name }, SYS);
    }
    order = String((await ql.insert(ORDER, { name: 'go' }, SYS)).id);
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  const look = async (locale: string | undefined) => {
    const answered = await call('starter', locale, 'POST', `/actions/${ORDER}/lx_look`, { recordId: order, params: {} });
    const refused = await call('starter', locale, 'POST', `/actions/${ORDER}/lx_look`, { recordId: order, params: { stop: true } });
    const read = await call('starter', locale, 'GET', `/data/${ORDER}/${order}`);
    const exported = await call('starter', locale, 'GET', `/data/${ORDER}/export`);
    expect([answered.status, refused.status, read.status, exported.status], answered.raw + refused.raw).toEqual([200, 400, 200, 200]);
    return {
      action: [answered.json.data.shown, answered.json.data.stored],
      page: [read.json.record.shown, read.json.record.stored],
      export: exported.raw.trim().split('\n').at(-1)!.split(',').slice(-2).map((cell) => cell.trim()),
      refusal: refused.json.error.userMessage,
    };
  };
  const all = (shown: string, refusal: string) => ({ action: [shown, ZH], page: [shown, ZH], export: [shown, ZH], refusal });

  it('a marked text is in the reader\'s language on every face, an unmarked one in the organization\'s', async () => {
    expect(await look('en')).toEqual(all(EN, 'Already confirmed.'));
    expect(await look('zh-CN')).toEqual(all(ZH, '已经确认。'));
  });

  it('a reader whose language has no translation gets the declared sentence everywhere, never a mix', async () => {
    expect(await look('fr-FR')).toEqual(all(EN, 'Already confirmed.'));
    // The console fills the frame's hole with the answer's `shown`: both are the declared text.
    const frame = async (locale: string) => {
      const { status, json, raw } = await call('starter', locale, 'GET', `/meta/object/${ORDER}`);
      expect(status, raw).toBe(200);
      const { late } = (json.data?.item ?? json.item ?? json.data ?? json).actions.find((a: Row) => a.name === 'lx_look').outcomeMessages;
      return typeof late === 'string' ? late : late.source;
    };
    expect(await frame('fr-FR')).toBe('Late in paying: {{ result.shown }}');
    expect(await frame('zh-CN')).toBe('付款已迟：{{ result.shown }}');
  });

  it('a request that names no language, where nobody set one, is answered in the app\'s default (#47175)', async () => {
    expect(await look(undefined)).toEqual(all(ZH, '已经确认。'));
  });

  it('a write nobody asked for is in the organization\'s language', async () => {
    const { id } = await ql.insert(LOG, { name: 'nobody' }, SYS);
    expect(await ql.findOne(LOG, { where: { id }, ...SYS })).toMatchObject({ shown: ZH, locale: 'undefined' });
  });

  // The person who reads the answer gets it in their language: the steps a
  // decision runs answer the approver, whoever started the flow.
  it.each([['zh-CN', 'en', ZH, EN, 'Already confirmed.'], ['en', 'zh-CN', EN, ZH, '已经确认。']])(
    'started in %s and approved in %s: the step after the approval answers in the approver\'s language (#47181)', async (starter, approver, opened, shown, refusal) => {
      const decide = async (name: string) => {
        const { id } = await ql.insert(ORDER, { name }, SYS);
        const started = await call('starter', starter, 'POST', '/automation/lx_follow/trigger', { params: { orders: [{ id }] } });
        expect(started.json?.data?.status, started.raw).toBe('paused');
        const [request] = await ql.find('sys_approval_request', { where: { record_id: id }, ...SYS });
        // The request keeps the record as the starter was shown it.
        expect(JSON.parse(request.payload_json)).toMatchObject({ shown: opened, stored: ZH });
        return call('approver', approver, 'POST', `/approvals/requests/${request.id}/approve`, { comment: 'ok' });
      };
      const name = `after-${starter}`;
      expect((await decide(name)).status).toBe(200);
      expect(await ql.findOne(LOG, { where: { name }, ...SYS })).toMatchObject({ shown, locale: approver });
      expect((await decide('stop')).json).toMatchObject({ code: 'RESUME_FAILED', userMessage: refusal });
    });

  // The answer is in the sender's language; the run keeps the starter's, which
  // is what anybody who opens the waiting screen reads.
  it.each([['zh-CN', 'en', '第一步', '第二步', 'Second step', 'Already confirmed.'], ['en', 'zh-CN', 'First step', 'Second step', '第二步', '已经确认。']])(
    'a wizard started in %s and continued in %s answers in the language of each request, and keeps the starter\'s (#47181)', async (starter, sender, first, kept, answered, refusal) => {
      const started = await call('starter', starter, 'POST', '/automation/lx_wizard/trigger', {});
      expect(started.json?.data, started.raw).toMatchObject({ status: 'paused', screen: { title: first } });
      const run = `/automation/lx_wizard/runs/${started.json.data.runId}`;
      expect((await call('starter', sender, 'POST', `${run}/resume`, {})).json?.data).toMatchObject({ status: 'paused', screen: { nodeId: 'two', title: answered } });
      expect((await call('starter', sender, 'GET', `${run}/screen`)).raw).toContain(kept);
      expect((await call('starter', sender, 'POST', `${run}/resume`, {})).raw).toContain(refusal);
    });

  // Last in this block: they set the language the others read as unset.
  const inEnglish = { action: [EN, EN], page: [EN, EN], export: [EN, EN], refusal: 'Already confirmed.' };
  const settings = () => stack.kernel.getService('settings') as { set(namespace: string, key: string, value: unknown, ctx?: object): Promise<unknown> };

  it('a language the environment sets wins over the app\'s default for such a request (#47175)', async () => {
    process.env.OS_LOCALIZATION_LOCALE = 'en';
    try {
      // A process reads the variable from its start; a settings write makes this one read it again.
      await settings().set('localization', 'timezone', 'UTC', {});
      expect(await look(undefined)).toEqual(inEnglish);
    } finally {
      delete process.env.OS_LOCALIZATION_LOCALE;
      await settings().set('localization', 'timezone', 'UTC', {});
    }
    expect(await look(undefined)).toEqual(all(ZH, '已经确认。'));
  });

  it('a language somebody saved in Localization wins too, and a header wins over it (#47175)', async () => {
    await settings().set('localization', 'locale', 'en', {});
    expect(await look(undefined)).toEqual(inEnglish);
    expect((await look('zh-CN')).refusal).toBe('已经确认。');
  });
});

describe('#47175: an app that declares no default language', () => {
  it('still answers a request that names none in English', async () => {
    const { i18n: _declared, ...undeclared } = app as Row;
    const stack = await bootStack(undeclared as never, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, member] }),
      extraPlugins: [new ApprovalsServicePlugin()],
    });
    try {
      const token = await stack.signUp(mail('undeclared'));
      const ql: any = await stack.kernel.getServiceAsync('objectql');
      const user = await ql.findOne('sys_user', { where: { email: mail('undeclared') }, ...SYS });
      await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: member.name }, SYS);
      const refused = async (locale?: string) => {
        const res = await stack.api(`/data/${LOG}`, {
          method: 'POST', body: JSON.stringify({ name: 'stop' }),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(locale ? { 'Accept-Language': locale } : {}) },
        });
        return JSON.parse(await res.text());
      };
      expect(JSON.stringify(await refused())).toContain('Already confirmed.');
      // CONTROL: the translation is there for a caller who asks for it.
      expect(JSON.stringify(await refused('zh-CN'))).toContain('已经确认。');
    } finally {
      await stack.stop();
    }
  }, 180_000);
});
