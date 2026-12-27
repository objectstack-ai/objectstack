// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A hook body whose change to `ctx.result` cannot be carried back fails the
// request, and the answer of a write says that the write is stored exactly when
// it is, so that nobody sends it twice. Asked at the REST doors for a create, an
// update and a delete, each beside what the store holds afterwards. A read, and
// a write that is rolled back, say nothing of the kind.
//
// A write that is stored is finished before the error leaves: the hooks after
// the refused one, the roll-up and the realtime event have what a write that is
// answered gives them.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';

type Row = Record<string, any>;
type Verb = 'create' | 'update' | 'delete';

const WRITES = ['afterInsert', 'afterUpdate', 'afterDelete'];
const BEFORE = ['beforeInsert', 'beforeUpdate', 'beforeDelete'];
const UNCARRIED = { language: 'js', source: 'ctx.result = () => 1;' };
const QUIET = { language: 'js', source: 'void 0;' };

/** Each object, the policy of its hook, and what else is declared on it. */
const OBJECTS: Array<{ name: string; what: string; stored: boolean; policy: Row; events?: string[]; beside?: Row }> = [
  { name: 'hrw_log', what: '`onError: \'log\'` and nothing else', stored: true, policy: { onError: 'log' } },
  { name: 'hrw_abort', what: '`onError: \'abort\'`', stored: false, policy: { onError: 'abort' } },
  { name: 'hrw_cond', what: '`log` with a condition', stored: false, policy: { onError: 'log', condition: 'true' } },
  { name: 'hrw_before', what: '`log` beside a before hook', stored: false, policy: { onError: 'log' }, beside: { events: BEFORE, onError: 'log' } },
  { name: 'hrw_other', what: '`log` beside another hook that can abort', stored: false, policy: { onError: 'log' }, beside: { events: WRITES, priority: 900 } },
  { name: 'hrw_read', what: 'a read', stored: false, policy: { onError: 'log' }, events: ['afterFind'] },
];

/** A child of `hrw_team`, whose `total` it moves, with the refused hook at the default priority and before all others. */
const CHILDREN = [{ name: 'hrw_task', hook: {} }, { name: 'hrw_first', hook: { priority: 50 } }];
const CHILD_OBJECTS = [
  ObjectSchema.create({
    name: 'hrw_team', label: 'Team', pluralLabel: 'Teams', sharingModel: 'public_read_write', fields: {
      name: Field.text({ label: 'Name' }),
      ...Object.fromEntries(CHILDREN.map(({ name }) => [`${name}_total`, Field.summary({ label: 'Total', summaryOperations: { object: name, field: 'points', function: 'sum' } } as any)])),
    },
    actions: [{ name: 'hrw_add', label: 'Add', type: 'script', locations: ['record'], body: { language: 'js', capabilities: ['api.write'], source: `await ctx.api.object('hrw_task').insert({ id: 'by_action', name: 'after', points: 1, team: ctx.record.id });` } },
      // Its handler is code, registered below: a body may not delete for good.
      { name: 'hrw_erase', label: 'Erase', type: 'script', locations: ['record'], target: 'hrw_erase' }],
  } as any),
  ...CHILDREN.map(({ name }) => ObjectSchema.create({
    name, label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'public_read_write',
    fields: { name: Field.text({ label: 'Name' }), points: Field.number({ label: 'Points' }), team: Field.lookup('hrw_team', { label: 'Team' }) },
  } as any)),
];

const fixture = defineStack({
  manifest: { id: 'com.dogfood.hook-stored', namespace: 'hrw', version: '0.0.0', type: 'app', name: 'Hook Stored Fixture', description: 'Hooks whose change cannot be carried back.' },
  objects: [...CHILD_OBJECTS, ...OBJECTS.map(({ name }) => ObjectSchema.create({
    name, label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'public_read_write', fields: { name: Field.text({ label: 'Name' }) },
  }))],
  hooks: [...CHILDREN.map(({ name, hook }) => ({ name: `${name}_shape`, object: name, events: WRITES, body: UNCARRIED, onError: 'log', ...hook })), ...OBJECTS.flatMap(({ name, policy, events = WRITES, beside }) => [
    { name: `${name}_shape`, object: name, events, body: UNCARRIED, ...policy },
    ...(beside ? [{ name: `${name}_beside`, object: name, body: QUIET, ...beside }] : []),
  ])],
} as never);

describe('a change to ctx.result that cannot be carried back, at the REST doors', () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';

  beforeAll(async () => {
    stack = await bootStack(fixture);
    ql = await stack.kernel.getServiceAsync('objectql');
    token = await stack.signIn();
    // Through the driver, past the hooks: a row for the update, the delete and the read.
    for (const { name } of OBJECTS) for (const id of ['edit', 'drop']) await ql.getDriverForObject(name).create(name, { id, name: 'before', organization_id: DEFAULT_ORGANIZATION_ID });
  }, 120_000);
  afterAll(async () => { await stack?.stop(); });

  const stored = async (object: string, id: string): Promise<Row | undefined> =>
    ((await ql.getDriverForObject(object).find(object, { where: { id } })) as Row[])[0];

  const refused = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: (await res.json()) as Row };
  };
  const write = (object: string, verb: Verb) =>
    verb === 'create' ? refused('POST', `/data/${object}`, { id: 'made', name: 'after' })
      : verb === 'update' ? refused('PATCH', `/data/${object}/edit`, { name: 'after' })
        : refused('DELETE', `/data/${object}/drop`);
  const isStored = async (object: string, verb: Verb) =>
    verb === 'create' ? !!(await stored(object, 'made'))
      : verb === 'update' ? (await stored(object, 'edit'))?.name === 'after'
        : !(await stored(object, 'drop'));

  const cases = OBJECTS.filter((o) => !o.events).flatMap((o) => (['create', 'update', 'delete'] as const).map((verb) => ({ ...o, verb })));
  it.each(cases)('$verb, $what', async ({ name, verb, stored: expected }) => {
    const answer = await write(name, verb);
    expect(answer).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } });
    expect(await isStored(name, verb)).toBe(expected);
    if (!expected) expect(answer.body).not.toHaveProperty('userMessage');
    else expect(answer.body.userMessage).toMatch(verb === 'delete' ? /^The Ticket was deleted, / : /^The Ticket was saved, .*Do not save it again/);
  });

  it('in the caller\'s language', async () => {
    const res = await stack.api('/data/hrw_log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Accept-Language': 'zh-CN' },
      body: JSON.stringify({ name: 'after' }),
    });
    expect((await res.json() as Row).userMessage).toMatch(/^该Ticket已保存/);
  });

  it('a read', async () => {
    for (const path of ['/data/hrw_read', '/data/hrw_read/edit']) {
      const answer = await refused('GET', path);
      expect(answer).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } });
      expect(answer.body).not.toHaveProperty('userMessage');
    }
  });

  it('a request that holds its own transaction over several writes takes them all back', async () => {
    const answer = await refused('POST', '/batch', { operations: [
      { object: 'hrw_read', action: 'create', data: { id: 'first', name: 'x' } },
      { object: 'hrw_log', action: 'create', data: { id: 'second', name: 'x' } },
    ] });
    expect(answer.status).toBe(500);
    expect(JSON.stringify(answer.body)).not.toMatch(/was saved|do not send it again/i);
    expect([await stored('hrw_read', 'first'), await stored('hrw_log', 'second')]).toEqual([undefined, undefined]);
  });

  describe.each(CHILDREN)('a stored write is finished: $name', ({ name }) => {
    /** What a hook registered in code, as the platform's own are, and the realtime event were given. */
    let ran: string[] = [];
    beforeAll(async () => {
      for (const event of WRITES) {
        ql.registerHook(event, async (ctx: any) => { ran.push(`${event} ${(ctx.result ?? ctx.previous)?.id ?? ctx.input.id}`); }, { object: name });
      }
      ql.setRealtimeService({ publish: async (e: Row) => { if (e.object === name) ran.push(`${e.type} ${e.payload.recordId}`); } });
      ql.registerAction('hrw_team', 'hrw_erase', async (actx: any) => { await actx.api.object(actx.record.id).delete({ where: { id: 'd' }, permanent: true }); });
      await ql.getDriverForObject('hrw_team').create('hrw_team', { id: name, name: 'team', organization_id: DEFAULT_ORGANIZATION_ID });
    }, 60_000);

    const row = (id: string, points: number) => ({ id, name: 'after', points, team: name });
    const MORE = { options: { continueOnError: true } };
    // In this order: each finds what the ones before it left.
    const steps: Array<{ what: string; write: () => Promise<{ status: number; body: Row }>; verb: 'saved' | 'deleted'; ran: string[]; rows: Row; total: number }> = [
      { what: 'create', write: () => refused('POST', `/data/${name}`, row('a', 1)), verb: 'saved',
        ran: ['afterInsert a', 'data.record.created a'], rows: { a: 1 }, total: 1 },
      { what: 'batch create', write: () => refused('POST', `/data/${name}/createMany`, [row('b', 2), row('c', 4), row('d', 8)]), verb: 'saved',
        ran: ['afterInsert b', 'afterInsert c', 'afterInsert d', 'data.record.created b', 'data.record.created c', 'data.record.created d'], rows: { a: 1, b: 2, c: 4, d: 8 }, total: 15 },
      { what: 'update', write: () => refused('PATCH', `/data/${name}/a`, { points: 10 }), verb: 'saved',
        ran: ['afterUpdate a', 'data.record.updated a'], rows: { a: 10, b: 2, c: 4, d: 8 }, total: 24 },
      { what: 'bulk update', write: () => refused('POST', `/data/${name}/updateMany`, { ...MORE, records: ['b', 'c'].map((id) => ({ id, data: { points: 20 } })) }), verb: 'saved',
        ran: ['afterUpdate b', 'data.record.updated b', 'afterUpdate c', 'data.record.updated c'], rows: { a: 10, b: 20, c: 20, d: 8 }, total: 58 },
      { what: 'delete', write: () => refused('DELETE', `/data/${name}/a`), verb: 'deleted',
        ran: ['afterDelete a', 'data.record.deleted a'], rows: { b: 20, c: 20, d: 8 }, total: 48 },
      // No data route takes `permanent`, so it is asked at the action door.
      { what: 'permanent delete', write: async () => {
        const { status, body } = await refused('POST', '/actions/hrw_team/hrw_erase', { recordId: name });
        return { status, body: body.error };
      }, verb: 'deleted',
        ran: ['afterDelete d', 'data.record.deleted d'], rows: { b: 20, c: 20 }, total: 40 },
      { what: 'bulk delete', write: () => refused('POST', `/data/${name}/deleteMany`, { ...MORE, ids: ['b', 'c'] }), verb: 'deleted',
        ran: ['afterDelete b', 'data.record.deleted b', 'afterDelete c', 'data.record.deleted c'], rows: {}, total: 0 },
    ];

    it.each(steps)('$what', async ({ write: send, verb, rows, total, ran: expected }) => {
      ran = [];
      const answer = await send();
      const sentence = expect.stringMatching(new RegExp(`^The Ticket was ${verb}, `));
      if (Array.isArray(answer.body.results)) {
        expect(answer.body.results.map((r: Row) => [r.success, r.errors?.[0]])).toEqual(answer.body.results.map(() => [false, expect.objectContaining({ code: 'INTERNAL_ERROR', userMessage: sentence })]));
      } else {
        expect(answer).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR', userMessage: sentence } });
      }
      const kept = (await ql.getDriverForObject(name).find(name, {})) as Row[];
      expect({ ran, rows: Object.fromEntries(kept.map((r) => [r.id, r.points])), total: Number((await stored('hrw_team', name))?.[`${name}_total`]) }).toEqual({ ran: expected, rows, total });
    });
  });

  it('an action whose body makes such a write', async () => {
    const answer = await refused('POST', '/actions/hrw_team/hrw_add', { recordId: 'hrw_task' });
    expect(answer).toMatchObject({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error', userMessage: expect.stringMatching(/^The Ticket was saved, .*Do not save it again/) } } });
    expect(await stored('hrw_task', 'by_action')).toMatchObject({ name: 'after' });
  });

  it('an import counts the stored rows as created, with a note, and stores none twice', async () => {
    const answer = await refused('POST', '/data/hrw_task/import', { format: 'json', rows: [{ name: 'i1', points: 1 }, { name: 'i2', points: 2 }] });
    expect(answer).toMatchObject({ status: 200, body: { created: 2, errors: 0 } });
    for (const row of answer.body.results) expect(row).toMatchObject({ ok: true, action: 'created', code: 'INTERNAL_ERROR', error: expect.stringMatching(/was saved, .*Do not save it again/) });
    const kept = ((await ql.getDriverForObject('hrw_task').find('hrw_task', {})) as Row[]).map((r) => r.name).filter((n) => /^i\d$/.test(n));
    expect(kept.sort()).toEqual(['i1', 'i2']);
  });
});
