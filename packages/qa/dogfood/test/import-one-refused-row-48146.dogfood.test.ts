// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48146] One refused row of an import is one failed row, also for a person who may
// not edit `owner_id`. An import sends its rows together and, when that call is
// refused, one by one. What the platform or a hook put into a row the first time
// was then read as the person's own value, and field security refused every row.
// Over the real HTTP stack, by ordinary signed-in people.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field, defineMapping } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, any>;
const NOTE = 'irr_note';
const TASK = 'irr_task';
const LOG = 'irr_log';
const SYS = { context: { isSystem: true } };
const SENTENCE = 'A task is never called bad.';

const app = defineStack({
  manifest: { id: 'com.dogfood.import-refused-row', namespace: 'irr', version: '0.0.0', type: 'app', name: 'Import refused row' },
  objects: [
    ObjectSchema.create({
      name: NOTE, label: 'Note', sharingModel: 'private', nameField: 'name',
      fields: { name: Field.text({ label: 'Name', required: true }), text: Field.text({ label: 'Text' }) },
      indexes: [{ fields: ['name'], unique: 'organization' }],
    }),
    ObjectSchema.create({
      name: TASK, label: 'Task', sharingModel: 'private', nameField: 'name',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        stage: Field.text({ label: 'Stage', defaultValue: 'new' }),
        mark: Field.text({ label: 'Mark' }),
        extra: Field.json({ label: 'Extra' }),
      },
    }),
    ObjectSchema.create({ name: LOG, label: 'Log', sharingModel: 'public_read_write', nameField: 'name', fields: { name: Field.text({ label: 'Name' }) } }),
  ],
  mappings: [defineMapping({ name: 'irr_notes', label: 'Notes', targetObject: NOTE, mode: 'insert', fieldMapping: [{ source: 'Title', target: 'name' }] })],
  hooks: [{
    name: 'irr_task_judge', object: TASK, events: ['beforeInsert'],
    body: {
      language: 'js', capabilities: ['api.write'],
      source: `ctx.input.mark = 'seen'; if (ctx.input.extra) { const extra = ctx.input.extra; extra.list.push('hook'); ctx.input.extra = extra; } await ctx.api.object('${LOG}').insert({ name: String(ctx.input.name) }); if (ctx.input.name === 'bad') throw new Error(${JSON.stringify(SENTENCE)});`,
    },
  }],
} as any);

const may = { allowRead: true, allowCreate: true, allowEdit: true };
const objects = { [NOTE]: may, [TASK]: may, [LOG]: may, sys_import_job: { allowRead: true } };
const shut = { readable: true, editable: false };
const PEOPLE = {
  open: PermissionSetSchema.parse({ name: 'irr_open', label: 'Open', objects }),
  locked: PermissionSetSchema.parse({
    name: 'irr_locked', label: 'Locked', objects,
    fields: { [`${NOTE}.owner_id`]: shut, [`${TASK}.owner_id`]: shut, [`${TASK}.stage`]: shut, [`${TASK}.mark`]: shut },
  }),
};
type Person = keyof typeof PEOPLE;

describe('[#48146] one refused row of an import fails alone', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;

  const call = async (who: Person, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[who], method, path, body as any);
    return { status: res.status, body: await res.json().catch(() => undefined) as any };
  };
  const load = (who: Person, object: string, rows: Row[], more: Row = {}) =>
    call(who, 'POST', `/data/${object}/import`, { format: 'json', rows, ...more });
  const said = (answer: { body: any }) => (answer.body?.results ?? []).map((r: Row) => r.code ?? r.action);
  const stored = async (object: string, name: string): Promise<Row[]> => ql.find(object, { where: { name }, ...SYS });

  beforeAll(async () => {
    stack = await bootStack(app, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, PermissionSetSchema.parse({ name: 'irr_base', label: 'Base', objects: {} }), ...Object.values(PEOPLE)],
        fallbackPermissionSet: 'irr_base',
      }),
    });
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    await stack.signIn();
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const email = `irr-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = (await ql.find('sys_user', { where: { email }, ...SYS }))[0].id;
      await ql.insert('sys_user_permission_set', { user_id: userId[who], permission_set: PEOPLE[who].name }, SYS);
      expect((await call(who, 'POST', `/data/${NOTE}`, { name: `${who}-a` })).status).toBe(201);
    }
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  for (const who of Object.keys(PEOPLE) as Person[]) {
    describe(`a person whose owner field is ${who}`, () => {
      const n = (name: string) => `${who}-${name}`;

      it('the card: a duplicate is reported, the new row beside it is saved and is the person\'s', async () => {
        const answer = await load(who, NOTE, [{ name: n('new') }, { name: n('a') }, { name: n('last') }]);
        expect(said(answer), JSON.stringify(answer.body)).toEqual(['created', 'UNIQUE_VIOLATION', 'created']);
        expect((await stored(NOTE, n('new'))).map((r) => r.owner_id)).toEqual([userId[who]]);
      });

      it('the same through a saved mapping, and through a background import', async () => {
        const mapped = await load(who, NOTE, [], { format: 'csv', csv: `Title\n${n('m1')}\n${n('a')}`, rows: undefined, mappingName: 'irr_notes' });
        expect(said(mapped), JSON.stringify(mapped.body)).toEqual(['created', 'UNIQUE_VIOLATION']);

        const job = (await call(who, 'POST', `/data/${NOTE}/import/jobs`, { format: 'json', rows: [{ name: n('j1') }, { name: n('a') }] })).body;
        await expect.poll(async () => (await call(who, 'GET', `/data/import/jobs/${job.jobId}`)).body?.status, { timeout: 20_000 })
          .not.toMatch(/pending|running|queued/);
        const results = await call(who, 'GET', `/data/import/jobs/${job.jobId}/results`);
        expect(said(results), JSON.stringify(results.body)).toEqual(['created', 'UNIQUE_VIOLATION']);
      });

      it('the same when the import updates and creates in one file', async () => {
        const first = (await stored(NOTE, n('a')))[0]!;
        const answer = await load(who, NOTE, [{ id: first.id, name: n('a'), text: 'moved' }, { name: n('u1') }, { name: n('a') }], { writeMode: 'upsert', matchFields: ['id'] });
        expect(said(answer), JSON.stringify(answer.body)).toEqual(['updated', 'created', 'UNIQUE_VIOLATION']);
        expect((await stored(NOTE, n('a')))[0]).toMatchObject({ text: 'moved', owner_id: userId[who] });
      });

      it('a hook that refuses one row: the others are saved with its value, a default, and one line of its log each', async () => {
        await ql.delete(LOG, { where: {}, multi: true, ...SYS });
        const answer = await load(who, TASK, [{ name: n('t1'), extra: { list: ['sent'] } }, { name: 'bad' }, { name: n('t2') }], { runAutomations: true });
        expect(said(answer), JSON.stringify(answer.body)).toEqual(['created', 'HOOK_ABORTED', 'created']);
        expect((await stored(TASK, n('t1')))[0]).toMatchObject({ stage: 'new', mark: 'seen', extra: { list: ['sent', 'hook'] }, owner_id: userId[who] });
        expect((await ql.find(LOG, SYS)).map((r: Row) => r.name).sort()).toEqual([n('t1'), n('t2')]);
      });

      it('the other doors that write several rows', async () => {
        const batch = await call(who, 'POST', `/data/${NOTE}/batch`, { operation: 'create', records: [{ data: { name: n('b1') } }, { data: { name: n('a') } }, { data: { name: n('b2') } }], options: { continueOnError: true } });
        expect(batch.body?.results?.map((r: Row) => r.success), JSON.stringify(batch.body)).toEqual([true, false, true]);
        const many = await call(who, 'POST', `/data/${NOTE}/createMany`, [{ name: n('c1') }, { name: n('a') }]);
        expect(many.status, JSON.stringify(many.body)).toBe(409); // one save: all or none, and the real reason
        expect(await stored(NOTE, n('c1'))).toEqual([]);
      });
    });
  }

  it('an owner the person does send is still refused, for its row alone', async () => {
    for (const owner of [userId.locked, userId.open]) {
      const name = `sent-${owner}`;
      const answer = await load('locked', NOTE, [{ name: `${name}-1` }, { name, owner_id: owner }, { name: `${name}-2` }]);
      expect(said(answer), JSON.stringify(answer.body)).toEqual(['created', 'PERMISSION_DENIED', 'created']);
      expect(await stored(NOTE, name)).toEqual([]);
    }
    const alone = await call('locked', 'POST', `/data/${NOTE}`, { name: 'sent-alone', owner_id: userId.locked });
    expect(alone.status, JSON.stringify(alone.body)).toBe(403);
  });

  it('a field the person may not edit is still refused when the row names it, and a hook\'s value never is', async () => {
    const answer = await load('locked', TASK, [{ name: 'f1' }, { name: 'f2', mark: 'mine' }, { name: 'f3', stage: 'mine' }], { runAutomations: true });
    expect(said(answer), JSON.stringify(answer.body)).toEqual(['created', 'PERMISSION_DENIED', 'PERMISSION_DENIED']);
  });
});
