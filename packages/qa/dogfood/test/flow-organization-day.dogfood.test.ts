// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0053 D-D1 item 16] In a flow, `today()` is the organization's day, and
// it is the day the flow's own filters name.
//
// One real boot, with the zone set through the settings door an administrator
// uses. The zone is one whose calendar is on another day than UTC's at the
// moment the test runs, so an expression left on UTC names another day.
//
//   - a run as the member, a run as the system, and a run that names nobody:
//     the day `today()` names, and the records a filter on it finds, beside the
//     records `{today}` finds;
//   - a start condition on the day, fired by a member's write and by a system
//     write that names no user, and the preview of that member's write;
//   - a run parked at a screen while the setting changes;
//   - a screen whose fields are shown by the day: the fields the console draws
//     over the served screen are the ones the submit asks for.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import type { Flow } from '@objectstack/spec/automation';
import { evalFieldPredicate } from '@objectstack/formula';
import type { IAutomationService, ScreenSpec } from '@objectstack/spec/contracts';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const EVENT = 'fod_event';
const TASK = 'fod_task';
const FIRED = 'fod_fired';
const SYS = { isSystem: true } as const;
const cel = (source: string) => ({ dialect: 'cel', source });

/** One of the two is always on another calendar day than UTC. */
const NOW = Date.now();
const ZONE = new Date(NOW).getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
const dayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(NOW));
const LOCAL_DAY = dayIn(ZONE);
const UTC_DAY = dayIn('UTC');

const object = (name: string, label: string, fields: Record<string, unknown>) =>
  ObjectSchema.create({ name, label, pluralLabel: `${label}s`, sharingModel: 'public_read_write', fields } as never);

const ofDay = (day: unknown) => ({ starts_at: { $gte: day, $lte: day } });

/** start → the day → the events of `today()` → the events of `{today}` → end. */
const readFlow = (name: string, runAs: 'user' | 'system'): Flow => ({
  name, label: name, type: 'autolaunched', runAs,
  variables: ['day', 'by_cel', 'by_token'].map((variable) => ({ name: variable, type: 'text', isOutput: true })),
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'name_day', type: 'assignment', label: 'Day', config: { assignments: { day: cel('isoDate(today())') } } },
    { id: 'cel', type: 'get_record', label: 'By CEL', config: { objectName: EVENT, filter: ofDay(cel('isoDate(today())')), limit: 50, outputVariable: 'by_cel' } },
    { id: 'token', type: 'get_record', label: 'By token', config: { objectName: EVENT, filter: ofDay('{today}'), limit: 50, outputVariable: 'by_token' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [['start', 'name_day'], ['name_day', 'cel'], ['cel', 'token'], ['token', 'end']].map(([source, target]) => ({ id: `${source}_${target}`, source, target })),
} as unknown as Flow);

/** Records which task fired it, when a task is updated and the day is `day`. */
const conditionFlow = (name: string, day: string): Flow => ({
  name, label: name, type: 'record_change', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: TASK, triggerType: 'record-after-update', condition: `isoDate(today()) == '${day}'` } },
    { id: 'mark', type: 'create_record', label: 'Mark', config: { objectName: FIRED, fields: { name, task: cel('record.name') } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'mark' }, { id: 'e2', source: 'mark', target: 'end' }],
} as unknown as Flow);

const screenFlow: Flow = {
  name: 'fod_screen', label: 'Screen', type: 'screen', runAs: 'user',
  variables: ['before', 'after'].map((variable) => ({ name: variable, type: 'text', isOutput: true })),
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'one', type: 'assignment', label: 'One', config: { assignments: { before: cel('isoDate(today())') } } },
    { id: 'ask', type: 'screen', label: 'Ask', config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } },
    { id: 'two', type: 'assignment', label: 'Two', config: { assignments: { after: cel('isoDate(today())') } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [['start', 'one'], ['one', 'ask'], ['ask', 'two'], ['two', 'end']].map(([source, target]) => ({ id: `${source}_${target}`, source, target })),
} as unknown as Flow;

/** One required field per day, each shown on that day only. */
const askFlow: Flow = {
  name: 'fod_ask', label: 'Ask', type: 'screen', runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { fields: [['local', LOCAL_DAY], ['utc', UTC_DAY]].map(([name, day]) => ({
      name, label: name, type: 'text', required: true, visibleWhen: `today() == date("${day}")`,
    })) } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [['start', 'ask'], ['ask', 'end']].map(([source, target]) => ({ id: `${source}_${target}`, source, target })),
} as unknown as Flow;

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.flow-day', namespace: 'fod', version: '0.0.0', type: 'app',
    name: 'Flow Day Fixture', description: 'Flows that name today.',
  },
  requires: ['automation', 'triggers'],
  objects: [
    object(EVENT, 'Event', { name: Field.text({ label: 'Name', required: true }), starts_at: Field.datetime({ label: 'Starts' }) }),
    object(TASK, 'Task', { name: Field.text({ label: 'Name', required: true }), note: Field.text({ label: 'Note' }) }),
    object(FIRED, 'Fired', { name: Field.text({ label: 'Name', required: true }), task: Field.text({ label: 'Task' }) }),
  ],
  flows: [
    readFlow('fod_as_user', 'user'), readFlow('fod_as_system', 'system'),
    conditionFlow('fod_on_local_day', LOCAL_DAY), conditionFlow('fod_on_utc_day', UTC_DAY),
    screenFlow, askFlow,
  ],
} as never);

describe('today() in a flow is the organization\'s day', () => {
  let stack: VerifyStack;
  let ql: any;
  let automation: IAutomationService;
  let admin: string;
  let adminId: string;
  let organization: string;

  const must = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBeLessThan(300);
    return JSON.parse(text);
  };
  const setZone = async (timezone: string) => {
    const res = await stack.raw('/api/settings/localization', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ timezone }),
    });
    expect(res.status, await res.text()).toBe(200);
  };
  const read = (output: any) => ({
    day: output?.day,
    by_cel: (output?.by_cel ?? []).map((row: { name: string }) => row.name),
    by_token: (output?.by_token ?? []).map((row: { name: string }) => row.name),
  });
  const firedFor = async (task: string) =>
    ((await ql.find(FIRED, { where: { task }, context: SYS })) as Array<{ name: string }>).map((row) => row.name).sort();

  beforeAll(async () => {
    stack = await bootStack(fixture as never, { automation: true, orgContext: true });
    ql = await stack.kernel.getServiceAsync('objectql');
    automation = stack.kernel.getService('automation') as IAutomationService;
    admin = await stack.signIn();
    adminId = String((await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, context: SYS })).id);
    organization = String((await ql.findOne('sys_member', { where: { user_id: adminId }, context: SYS })).organization_id);
    for (const [name, days] of [['yesterday', -1], ['now', 0], ['tomorrow', 1]] as const) {
      await must('POST', `/data/${EVENT}`, { name, starts_at: new Date(NOW + days * 86_400_000).toISOString() });
    }
  }, 240_000);

  afterAll(async () => { await stack?.stop(); });

  it.each([[ZONE, LOCAL_DAY], ['UTC', UTC_DAY]])('%s: a value and a filter name one day, whoever the run is for', async (zone, day) => {
    await setZone(zone);
    const asSystem = async (context: Record<string, unknown>) => {
      const run = await automation.execute('fod_as_system', context);
      expect(run.success, JSON.stringify(run)).toBe(true);
      return read(run.output);
    };
    const expected = { day, by_cel: ['now'], by_token: ['now'] };
    expect({
      'as the member': read((await must('POST', '/automation/fod_as_user/trigger', {})).data?.output),
      'as the system, for a member': await asSystem({ userId: adminId, tenantId: organization }),
      'as the system, for nobody': await asSystem({ tenantId: organization }),
      'naming nobody and no organization': await asSystem({}),
    }).toEqual({
      'as the member': expected,
      'as the system, for a member': expected,
      'as the system, for nobody': expected,
      'naming nobody and no organization': expected,
    });
  }, 60_000);

  it('a start condition holds on the organization\'s day, for a member\'s write, a system write and the preview', async () => {
    await setZone(ZONE);
    const byMember = await must('POST', `/data/${TASK}`, { name: 'by member' });
    const id = String(byMember.id ?? byMember.record?.id);
    const preview = await must('POST', '/automation/_record-starts', { object: TASK, recordId: id, changes: { note: 'x' } });
    expect(preview.data.flows.map((flow: { name: string }) => flow.name)).toEqual(['fod_on_local_day']);

    await must('PATCH', `/data/${TASK}/${id}`, { note: 'x' });
    expect(await firedFor('by member')).toEqual(['fod_on_local_day']);

    const bySystem = await ql.insert(TASK, { name: 'by system', organization_id: organization }, { context: SYS });
    await ql.update(TASK, { id: bySystem.id, note: 'x' }, { context: SYS });
    expect(await firedFor('by system')).toEqual(['fod_on_local_day']);
  }, 60_000);

  it('a run parked at a screen names the day of the setting it resumes under', async () => {
    await setZone('UTC');
    const paused = (await must('POST', '/automation/fod_screen/trigger', {})).data;
    expect(paused.status).toBe('paused');
    await setZone(ZONE);
    const done = (await must('POST', `/automation/fod_screen/runs/${paused.runId}/resume`, { inputs: { note: 'x' } })).data;
    expect(done.output).toMatchObject({ before: UTC_DAY, after: LOCAL_DAY });
  }, 60_000);

  it.each([[ZONE, 'local'], ['UTC', 'utc']])('%s: the screen shows the field "%s", and the submit asks for that one', async (zone, shown) => {
    await setZone(zone);
    const { runId } = (await must('POST', '/automation/fod_ask/trigger', {})).data;
    const { screen } = (await must('GET', `/automation/fod_ask/runs/${runId}/screen`)).data as { screen: ScreenSpec };
    // The console's own evaluator, over the screen as served (`visibleScreenFields`).
    const scope = Object.fromEntries(screen.fields.map((f) => [f.name, null]));
    const drawn = screen.fields
      .filter((f) => evalFieldPredicate(f.visibleWhen, scope, true, undefined, scope, undefined, screen.timezone))
      .map((f) => f.name);
    expect(drawn).toEqual([shown]);

    const resume = (inputs: Record<string, unknown>) =>
      stack.apiAs(admin, 'POST', `/automation/fod_ask/runs/${runId}/resume`, { inputs });
    const refused = await resume({});
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as any).error).toMatchObject({
      code: 'INVALID_SCREEN_INPUT', details: { fields: [{ field: shown, code: 'required' }] },
    });
    const done = await resume({ [shown]: 'x' });
    expect(done.status, await done.clone().text()).toBe(200);
  }, 60_000);
});
