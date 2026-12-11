// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetched = {
  answers: new Map<string, { status: number; body: unknown }>(),
  paths: [] as string[],
};
// The doors are answered at the global `fetch`, under the console's real
// authenticated fetch, not by mocking `@object-ui/auth`: the `unit` project
// runs `isolate: false`, so a sibling file that loaded `publicForms.ts` first
// leaves it bound to the real module and a `vi.mock` here never reaches it.
const answerDoor = async (input: RequestInfo | URL) => {
  const url = String(input);
  const path = url.slice(url.indexOf('/api/v1') + '/api/v1'.length);
  fetched.paths.push(path);
  const answer = [...fetched.answers.entries()].find(([prefix]) => path.startsWith(prefix))?.[1];
  if (!answer) return new Response('{}', { status: 404 });
  return new Response(JSON.stringify(answer.body), { status: answer.status });
};

import { afterSubmitOf, readAfterSubmitSources, type AfterSubmitSources } from './publicForms';

/**
 * objectstack#40327 — Setup › Public forms says where a submission goes: the
 * assignment rules the evaluator runs on the form's object, and the running
 * flows that send a `notify` when a record of it is created. Read as the
 * platform reads them, never by a definition alone.
 */

const tellOwner = (overrides: Record<string, unknown> = {}, startConfig: Record<string, unknown> = {}) => ({
  name: 'crm_lead_tell_owner',
  label: 'Tell the owner',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create', ...startConfig } },
    { id: 'tell', type: 'notify', config: { recipients: [] } },
    { id: 'end', type: 'end' },
  ],
  ...overrides,
});

const running = (name: string, extra: Record<string, unknown> = {}) => ({ name, enabled: true, bound: true, ...extra });

const sources = (over: Partial<AfterSubmitSources> = {}): AfterSubmitSources => ({
  declaredRules: { items: [] },
  ruleActivation: new Map(),
  organizationRules: [],
  flows: { items: [] },
  flowStates: [],
  ...over,
});

describe('afterSubmitOf — the assignment rules on the form\'s object', () => {
  it('names nothing when nothing routes the object', () => {
    expect(afterSubmitOf('crm_lead', sources())).toEqual({ rules: [], flows: [] });
  });

  it('a declared rule on the object counts, by its label; one on another object does not', () => {
    const s = sources({
      declaredRules: {
        items: [
          { name: 'lead_round_robin', label: 'Leads to sales', object: 'crm_lead', entries: [] },
          { name: 'case_rule', label: 'Cases', object: 'crm_case', entries: [] },
        ],
      },
    });
    expect(afterSubmitOf('crm_lead', s).rules).toEqual([{ name: 'lead_round_robin', label: 'Leads to sales' }]);
  });

  it('a declared rule switched off, by `active: false` or by the activation ledger, does not count', () => {
    const s = sources({
      declaredRules: [
        { name: 'off_by_body', object: 'crm_lead', active: false },
        { name: 'off_by_ledger', object: 'crm_lead' },
        { name: 'on_by_ledger', object: 'crm_lead' },
      ],
      ruleActivation: new Map([
        ['off_by_ledger', false],
        ['on_by_ledger', true],
      ]),
    });
    expect(afterSubmitOf('crm_lead', s).rules).toEqual([{ name: 'on_by_ledger', label: 'on_by_ledger' }]);
  });

  it('the organization\'s own rule counts unless switched off, and never under a declared rule\'s name', () => {
    const s = sources({
      declaredRules: [{ name: 'shared_name', label: 'Declared', object: 'crm_case' }],
      organizationRules: [
        { id: 'r1', name: 'web_leads', label: 'Web leads', object_name: 'crm_lead', active: true },
        { id: 'r2', name: 'paused', label: 'Paused', object_name: 'crm_lead', active: false },
        { id: 'r3', name: 'shared_name', label: 'Shadowed', object_name: 'crm_lead', active: true },
        { id: 'r4', name: 'cases', label: 'Cases', object_name: 'crm_case', active: true },
      ],
    });
    expect(afterSubmitOf('crm_lead', s).rules).toEqual([{ name: 'web_leads', label: 'Web leads' }]);
  });
});

describe('afterSubmitOf — the flows that tell someone', () => {
  it('a running flow on the object\'s creation with a notify node counts', () => {
    const s = sources({ flows: { items: [tellOwner()] }, flowStates: [running('crm_lead_tell_owner')] });
    expect(afterSubmitOf('crm_lead', s).flows).toEqual([{ name: 'crm_lead_tell_owner', label: 'Tell the owner' }]);
  });

  it('a create-or-update token fires on insert too; an update-only one does not', () => {
    const write = tellOwner({ name: 'on_write' }, { triggerType: 'record-after-write' });
    const update = tellOwner({ name: 'on_update' }, { triggerType: 'record-after-update' });
    const s = sources({ flows: [write, update], flowStates: [running('on_write'), running('on_update')] });
    expect(afterSubmitOf('crm_lead', s).flows.map((f) => f.name)).toEqual(['on_write']);
  });

  it('a flow the engine does not run does not count: switched off, trigger not armed, or not reported', () => {
    const s = sources({
      flows: [tellOwner({ name: 'off' }), tellOwner({ name: 'unarmed' }), tellOwner({ name: 'unknown' })],
      flowStates: [running('off', { enabled: false }), running('unarmed', { bound: false, unboundCause: 'binding_failed' })],
    });
    expect(afterSubmitOf('crm_lead', s).flows).toEqual([]);
  });

  it('a draft flow the engine runs counts: only the engine says whether a flow runs', () => {
    const s = sources({ flows: [tellOwner({ status: 'draft' })], flowStates: [running('crm_lead_tell_owner')] });
    expect(afterSubmitOf('crm_lead', s).flows).toHaveLength(1);
  });

  it('a flow on another object, or with no notify node, does not count', () => {
    const other = tellOwner({ name: 'other' }, { objectName: 'crm_case' });
    const silent = { ...tellOwner({ name: 'silent' }), nodes: tellOwner().nodes.filter((n) => n.type !== 'notify') };
    const s = sources({ flows: [other, silent], flowStates: [running('other'), running('silent')] });
    expect(afterSubmitOf('crm_lead', s).flows).toEqual([]);
  });

  it('a form with no object names nothing', () => {
    const s = sources({ flows: [tellOwner()], flowStates: [running('crm_lead_tell_owner')] });
    expect(afterSubmitOf(undefined, s)).toEqual({ rules: [], flows: [] });
  });
});

describe('readAfterSubmitSources', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(answerDoor));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetched.answers.clear();
    fetched.paths = [];
  });

  const client = (items: Record<string, unknown>) => ({
    meta: { getItems: vi.fn(async (type: string) => ({ items: items[type] ?? [] })) },
  });

  it('reads the declared rules, the ledger, the organization\'s rules, the flows and the engine\'s flow states', async () => {
    fetched.answers.set('/data/sys_metadata_activation', {
      status: 200,
      body: { success: true, data: { records: [{ metadata_type: 'assignment_rule', name: 'off', active: false }, { metadata_type: 'flow', name: 'x', active: false }] } },
    });
    fetched.answers.set('/data/sys_assignment_rule', {
      status: 200,
      body: { success: true, data: { records: [{ name: 'web_leads', object_name: 'crm_lead', active: true }] } },
    });
    fetched.answers.set('/automation/_status', { status: 200, body: { success: true, data: { flows: [running('f')] } } });
    const c = client({ assignment_rule: [{ name: 'off', object: 'crm_lead' }], flow: [tellOwner()] });
    const read = await readAfterSubmitSources(c);
    expect(c.meta.getItems.mock.calls.map(([type]) => type).sort()).toEqual(['assignment_rule', 'flow']);
    expect([...read.ruleActivation]).toEqual([['off', false]]);
    expect(read.organizationRules).toEqual([{ name: 'web_leads', object_name: 'crm_lead', active: true }]);
    expect(read.flowStates).toEqual([running('f')]);
    expect(afterSubmitOf('crm_lead', read).rules.map((r) => r.name)).toEqual(['web_leads']);
  });

  it('rejects when any read is refused, or a page comes back truncated: the line is then unreadable, never empty', async () => {
    fetched.answers.set('/data/sys_metadata_activation', { status: 200, body: { data: { records: [] } } });
    fetched.answers.set('/data/sys_assignment_rule', { status: 403, body: { success: false } });
    fetched.answers.set('/automation/_status', { status: 200, body: { data: { flows: [] } } });
    await expect(readAfterSubmitSources(client({}))).rejects.toThrow('sys_assignment_rule');

    fetched.answers.set('/data/sys_assignment_rule', { status: 200, body: { data: { records: [], hasMore: true } } });
    await expect(readAfterSubmitSources(client({}))).rejects.toThrow('more than');
  });
});
