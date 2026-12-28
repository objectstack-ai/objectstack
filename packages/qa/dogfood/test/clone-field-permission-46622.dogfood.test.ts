// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `POST /data/:object/:id/clone` by a caller who may not edit every field, end
// to end over HTTP. A clone is a create, so it is judged as the create the
// caller could have sent: a field the source left EMPTY is not part of it, a
// field that HOLDS a value is, and so is whatever `overrides` names.
//
// The caller who may edit everything is the control: the same source clones for
// both, and the copies hold the same values.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack, P } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
type Row = Record<string, any>;

const OBJ = 'cfp_review';

/** One field of each storage shape, none of them editable for the clerk. */
const LOCKED = {
  grade: Field.text({ label: 'Grade' }),
  remarks: Field.textarea({ label: 'Remarks' }),
  score: Field.number({ label: 'Score' }),
  signed_on: Field.date({ label: 'Signed On' }),
  signed_off: Field.boolean({ label: 'Signed Off' }),
  mentor: Field.lookup('cfp_mentor', { label: 'Mentor' }),
  tags: Field.select(['a', 'b'], { label: 'Tags', multiple: true }),
  detail: Field.json({ label: 'Detail' }),
} as const;

const Mentor = ObjectSchema.create({
  name: 'cfp_mentor', label: 'Mentor', pluralLabel: 'Mentors', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }) },
});
const Review = ObjectSchema.create({
  name: OBJ, label: 'Review', pluralLabel: 'Reviews', sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name' }),
    note: Field.text({ label: 'Note' }),
    ...LOCKED,
    stage: Field.text({ label: 'Stage', defaultValue: 'new' }),
    secret: Field.text({ label: 'Secret' }),
  },
});
/** Two text fields that keep an empty string: one is required, one's column takes no null. */
const Form = ObjectSchema.create({
  name: 'cfp_form', label: 'Form', pluralLabel: 'Forms', sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name' }),
    reason: Field.text({ label: 'Reason', required: true }),
    /** Required once `name` says so; judged on an empty string and on null alike. */
    why: Field.text({ label: 'Why', requiredWhen: P`record.name == 'asks why'` }),
    slot: Field.text({ label: 'Slot', storage: { notNull: true } }),
  },
});
const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.clone-field-permission', namespace: 'cfp', version: '0.0.0', type: 'app',
    name: 'Clone Field Permission Fixture', description: 'Records cloned by a caller who may not edit every field.',
  },
  objects: [Mentor, Review, Form],
} as never);

const objects = Object.fromEntries([OBJ, 'cfp_mentor', 'cfp_form'].map((o) => [
  o, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
]));
const editor = PermissionSetSchema.parse({ name: 'cfp_editor', label: 'Editor', objects });
const clerk = PermissionSetSchema.parse({
  name: 'cfp_clerk', label: 'Clerk', objects,
  fields: {
    ...Object.fromEntries([...Object.keys(LOCKED), 'stage'].map((f) => [`${OBJ}.${f}`, { readable: true, editable: false }])),
    [`${OBJ}.secret`]: { readable: false, editable: false },
    'cfp_form.reason': { readable: true, editable: false },
    'cfp_form.why': { readable: true, editable: false },
    'cfp_form.slot': { readable: true, editable: false },
  },
});

describe('POST /data/:object/:id/clone by a caller who may not edit every field', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = { editor: '', clerk: '' };

  beforeAll(async () => {
    stack = await bootStack(fixture, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, editor, clerk], fallbackPermissionSet: editor.name,
      }),
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const [who, set] of [['editor', editor.name], ['clerk', clerk.name]] as const) {
      const email = `cfp-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      const user = await ql.findOne('sys_user', { where: { email }, ...SYS });
      await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: set }, SYS);
    }
    await ql.insert('cfp_mentor', { id: 'm1', name: 'mentor' }, SYS);
  }, 120_000);
  afterAll(async () => { await stack?.stop(); });

  /** A source record holding `row` and nothing else: `stage`'s default is cleared again. */
  const seed = async (row: Row): Promise<string> => {
    const { id } = await ql.insert(OBJ, row, SYS);
    await ql.update(OBJ, { id, stage: null }, SYS);
    return id;
  };
  const stored = (id: string, object = OBJ): Promise<Row> => ql.findOne(object, { where: { id }, ...SYS });
  const count = async (): Promise<number> => (await ql.find(OBJ, { ...SYS })).length;
  const clone = async (who: keyof typeof token, id: string, body: Row = {}, object = OBJ): Promise<{ status: number; body: any }> => {
    const res = await stack.apiAs(token[who], 'POST', `/data/${object}/${id}/clone`, body as never);
    return { status: res.status, body: await res.json() };
  };

  const codeOf = (body: any): unknown => body.error?.code ?? body.code;
  /** The refusal of field permissions, and not some other 403. */
  const expectRefused = (res: { status: number; body: any }): void => {
    expect([res.status, codeOf(res.body)], JSON.stringify(res.body)).toEqual([403, 'PERMISSION_DENIED']);
  };

  it('succeeds when every field the caller may not edit is empty', async () => {
    const id = await seed({ name: 'empty', note: 'kept' });
    // The source is empty in every locked field: nothing here clones a value.
    const source = await stored(id);
    for (const f of Object.keys(LOCKED)) expect(source[f] ?? null, `the source's ${f}`).toBeNull();

    const copies: Row[] = [];
    for (const who of ['editor', 'clerk'] as const) {
      const res = await clone(who, id);
      expect(res.status, `${who}: ${JSON.stringify(res.body)}`).toBe(201);
      expect(res.body.droppedFields, 'nothing was taken from the caller').toBeUndefined();
      copies.push(await stored(res.body.id));
    }
    for (const copy of copies) {
      expect(copy).toMatchObject({ name: 'empty', note: 'kept' });
      for (const f of Object.keys(LOCKED)) expect(copy[f] ?? null, `the copy's ${f}`).toBeNull();
    }
  });

  it('gives an empty field its declared default, as a create that leaves it out does', async () => {
    const id = await seed({ name: 'cleared' });
    expect((await stored(id)).stage).toBeNull();
    for (const who of ['editor', 'clerk'] as const) {
      const res = await clone(who, id);
      expect(res.status, `${who}: ${JSON.stringify(res.body)}`).toBe(201);
      expect((await stored(res.body.id)).stage).toBe('new');
    }
  });

  it('leaves out a text field that was cleared, and the copy holds null', async () => {
    const id = await seed({ name: 'cleared text', grade: '', remarks: '' });
    expect(await stored(id), 'the source holds empty strings').toMatchObject({ grade: '', remarks: '' });
    for (const who of ['editor', 'clerk'] as const) {
      const res = await clone(who, id);
      expect(res.status, `${who}: ${JSON.stringify(res.body)}`).toBe(201);
      expect(await stored(res.body.id), who).toMatchObject({ grade: null, remarks: null });
    }
  });

  // Left out, `stage` would take its default, a value the source does not hold.
  it.each([
    ['an empty string in a field with a default', 'stage', ''],
    ['a text of spaces only', 'grade', '  '],
  ])('carries %s, so the clerk is refused', async (_what, field, value) => {
    const id = await seed({ name: 'carried' });
    await ql.update(OBJ, { id, [field]: value }, SYS);
    const refused = await clone('clerk', id);
    expectRefused(refused);
    expect(JSON.stringify(refused.body)).toContain(field);
    const res = await clone('editor', id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await stored(res.body.id))[field]).toBe(value);
  });

  it('carries an empty string in a field whose column takes no null', async () => {
    const { id } = await ql.insert('cfp_form', { name: 'slot', reason: 'r', slot: '' }, SYS);
    const refused = await clone('clerk', id, {}, 'cfp_form');
    expectRefused(refused);
    expect(JSON.stringify(refused.body)).toContain('slot');
    const res = await clone('editor', id, {}, 'cfp_form');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await stored(res.body.id, 'cfp_form')).slot).toBe('');
  });

  it('answers an empty required text field as the create does', async () => {
    const { id } = await ql.insert('cfp_form', { name: 'required', reason: 'r', slot: 's' }, SYS);
    // No write through the engine leaves a required field empty: this is a row from before the rule.
    await ql.getDriver('cfp_form').update('cfp_form', id, { reason: '' });
    expect((await stored(id, 'cfp_form')).reason).toBe('');
    const created = await stack.apiAs(token.editor, 'POST', '/data/cfp_form', { name: 'required', reason: '', slot: 's' } as never);
    const refusal: any = await created.json();
    const res = await clone('editor', id, {}, 'cfp_form');
    expect([res.status, codeOf(res.body)]).toEqual([created.status, codeOf(refusal)]);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(JSON.stringify(res.body)).toContain('reason');
    expectRefused(await clone('clerk', id, {}, 'cfp_form'));
  });

  it('leaves an empty string to requiredWhen, which answers it as it answers null', async () => {
    const { id } = await ql.insert('cfp_form', { name: 'no question', reason: 'r', slot: 's', why: '' }, SYS);
    const overrides = { reason: 'r', name: 'asks why' };
    const res = await clone('editor', id, { overrides }, 'cfp_form');
    const created = await stack.apiAs(token.editor, 'POST', '/data/cfp_form', { ...overrides, slot: 's', why: '' } as never);
    expect(created.status).toBe(400);
    expect([res.status, codeOf(res.body)], JSON.stringify(res.body)).toEqual([400, codeOf(await created.json())]);
    expect(JSON.stringify(res.body)).toContain('why');
    const kept = await clone('editor', id, {}, 'cfp_form');
    expect(kept.status, JSON.stringify(kept.body)).toBe(201);
    expect((await stored(kept.body.id, 'cfp_form')).why).toBeNull();
  });

  const VALUES: Row = {
    grade: 'A', remarks: 'good', score: 0, signed_on: '2026-01-31', signed_off: false, mentor: 'm1', tags: ['a'], detail: { a: 1 },
  };
  it.each(Object.keys(LOCKED))('refuses the clone when %s holds a value, and writes nothing', async (field) => {
    const id = await seed({ name: `holds ${field}`, [field]: VALUES[field] });
    const before = await count();
    const refused = await clone('clerk', id);
    expectRefused(refused);
    // The one field that holds a value is the one the refusal names.
    const named = [...Object.keys(LOCKED), 'stage'].filter((f) => new RegExp(`\\b${f}\\b`).test(JSON.stringify(refused.body)));
    expect(named).toEqual([field]);
    expect(await count()).toBe(before);
    expect((await clone('editor', id)).status, 'the control clones it').toBe(201);
  });

  it('refuses a field named in overrides, whether it carries a value or null', async () => {
    const id = await seed({ name: 'overridden' });
    const before = await count();
    for (const value of ['A', null]) {
      const res = await clone('clerk', id, { overrides: { grade: value } });
      expectRefused(res);
      expect(JSON.stringify(res.body)).toContain('grade');
    }
    expect(await count()).toBe(before);
  });

  it('answers the same whether a field the caller may not read is empty or not', async () => {
    const answers: Row[] = [];
    for (const secret of [null, 'classified']) {
      const id = await seed({ name: 'hidden', secret });
      const res = await clone('clerk', id);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(JSON.stringify(res.body)).not.toMatch(/secret|classified/);
      expect((await stored(res.body.id)).secret ?? null, 'the value does not travel').toBeNull();
      answers.push({ keys: Object.keys(res.body).sort(), record: Object.keys(res.body.record).sort() });
    }
    expect(answers[0]).toEqual(answers[1]);
  });
});
