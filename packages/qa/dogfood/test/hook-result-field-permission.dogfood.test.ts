// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A hook body's change to `ctx.result` reaches the caller, and the caller's own
// field permissions still decide what is served. The hook runs before field
// permissions are applied, so a field the caller may not read stays out of the
// answer when a hook sets it or rebuilds the row around it. Asked at the REST
// doors, on a list, a single record, an expanded lookup and the answers of a
// create and an update, under each `runAs`. A second caller who may read the
// field is the control: it is served what the hook wrote.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
type Row = Record<string, any>;

const Plan = ObjectSchema.create({
  name: 'hrp_plan', label: 'Plan', pluralLabel: 'Plans', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }), margin: Field.text({ label: 'Margin' }) },
});
const Step = ObjectSchema.create({
  name: 'hrp_step', label: 'Step', pluralLabel: 'Steps', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }), plan: Field.lookup('hrp_plan', { label: 'Plan' }) },
});

const RUN_AS = ['inherit', 'user', 'system'] as const;
const hookFor = (runAs: (typeof RUN_AS)[number], how: string, priority: number) => ({
  name: `hrp_${runAs}`, object: 'hrp_plan', events: ['afterFind', 'afterInsert', 'afterUpdate'], runAs, priority,
  body: { language: 'js', source: `const f = (r) => { ${how} }; ctx.result = Array.isArray(ctx.result) ? ctx.result.map(f) : ctx.result && f(ctx.result);` },
});
const fixture = defineStack({
  manifest: { id: 'com.dogfood.hook-result', namespace: 'hrp', version: '0.0.0', type: 'app', name: 'Hook Result Fixture', description: 'Hooks that rewrite a field.' },
  objects: [Plan, Step],
  hooks: [
    hookFor('inherit', `r.margin = 'set'; r.name += '+a'; return r;`, 1),
    hookFor('user', `return { ...r, name: r.name + '+b' };`, 2),
    hookFor('system', `return { ...r, margin: r.margin + ' again', name: r.name + '+c' };`, 3),
  ],
} as never);

const grants = Object.fromEntries(['hrp_plan', 'hrp_step'].map((o) => [o, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }]));
const reader = PermissionSetSchema.parse({ name: 'hrp_reader', label: 'Reader', objects: grants });
const withheld = PermissionSetSchema.parse({
  name: 'hrp_withheld', label: 'Withheld', objects: grants, fields: { 'hrp_plan.margin': { readable: false, editable: false } },
});

describe('a hook body\'s change to ctx.result and the caller\'s field permissions', () => {
  let stack: VerifyStack;
  const token: Record<'plain' | 'withheld', string> = { plain: '', withheld: '' };

  beforeAll(async () => {
    stack = await bootStack(fixture, {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, reader, withheld], fallbackPermissionSet: reader.name }),
    } as never);
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    for (const [who, set] of [['plain', reader.name], ['withheld', withheld.name]] as const) {
      const email = `hrp-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      const user = await ql.findOne('sys_user', { where: { email }, ...SYS });
      await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: set }, SYS);
    }
    await ql.insert('hrp_plan', { id: 'p1', name: 'plan', margin: 'stored' }, SYS);
    await ql.insert('hrp_step', { id: 's1', name: 'step', plan: 'p1' }, SYS);
  }, 120_000);
  afterAll(async () => { await stack?.stop(); });

  const ask = async (who: 'plain' | 'withheld', method: string, path: string, body?: unknown): Promise<any> => {
    const res = await stack.apiAs(token[who], method, path, body as never);
    expect(res.status, `${method} ${path}: ${await res.clone().text()}`).toBeLessThan(300);
    return res.json();
  };
  const rows = (b: any): Row[] => b.records ?? b.data ?? b;
  const record = (b: any): Row => b.record ?? b.data?.record ?? b;

  const DOORS: Array<[string, (who: 'plain' | 'withheld') => Promise<Row>]> = [
    ['a list', async (who) => rows(await ask(who, 'GET', '/data/hrp_plan')).find((r) => r.id === 'p1')!],
    ['a single record', async (who) => record(await ask(who, 'GET', '/data/hrp_plan/p1'))],
    ['a lookup in a list', async (who) => rows(await ask(who, 'GET', '/data/hrp_step?expand=plan'))[0].plan],
    ['a lookup of a single record', async (who) => record(await ask(who, 'GET', '/data/hrp_step/s1?expand=plan')).plan],
    ['the answer of a create', async (who) => record(await ask(who, 'POST', '/data/hrp_plan', { name: 'plan' }))],
    ['the answer of an update', async (who) => record(await ask(who, 'PATCH', '/data/hrp_plan/p1', { name: 'plan' }))],
  ];

  it.each(DOORS)('%s', async (_door, read) => {
    const served = await read('plain');
    expect(served, 'the control is served what the hooks wrote').toMatchObject({ name: 'plan+a+b+c', margin: 'set again' });
    const cut = await read('withheld');
    expect(cut.name).toBe('plan+a+b+c');
    expect(Object.keys(cut)).not.toContain('margin');
  });
});
