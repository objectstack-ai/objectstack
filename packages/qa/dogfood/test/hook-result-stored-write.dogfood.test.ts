// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A hook body whose change to `ctx.result` cannot be carried back fails the
// request, and the answer of a write says that the write is stored exactly when
// it is, so that nobody sends it twice. Asked at the REST doors for a create, an
// update and a delete, each beside what the store holds afterwards. A read, and
// a write that is rolled back, say nothing of the kind.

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

const fixture = defineStack({
  manifest: { id: 'com.dogfood.hook-stored', namespace: 'hrw', version: '0.0.0', type: 'app', name: 'Hook Stored Fixture', description: 'Hooks whose change cannot be carried back.' },
  objects: OBJECTS.map(({ name }) => ObjectSchema.create({
    name, label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'public_read_write', fields: { name: Field.text({ label: 'Name' }) },
  })),
  hooks: OBJECTS.flatMap(({ name, policy, events = WRITES, beside }) => [
    { name: `${name}_shape`, object: name, events, body: UNCARRIED, ...policy },
    ...(beside ? [{ name: `${name}_beside`, object: name, body: QUIET, ...beside }] : []),
  ]),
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
});
