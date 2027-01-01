// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `POST /data/:object/:id/clone` by a caller who may not edit every field, end
// to end over HTTP. A clone is a create, so it is judged as the create the
// caller could have sent: a field the source left EMPTY is not part of it, a
// field that HOLDS a value is, and so is whatever `overrides` names. A text `''`
// is a value for a caller who may edit the field, and empty for one who may not.
//
// The caller who may edit everything is the control: the same source clones for
// both, and the copies hold the same values.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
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
    remark_by_name: Field.text({ label: 'Remark By Name' }),
  },
  validations: [{
    // Refuses `null`, accepts `''`: the clone of a caller who may edit `note` must keep its `''`.
    name: 'note_answered', type: 'script', severity: 'error', message: 'Answer the note.',
    condition: 'record.name == "rule" && record.note == null', events: ['insert'],
  }],
});
const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.clone-field-permission', namespace: 'cfp', version: '0.0.0', type: 'app',
    name: 'Clone Field Permission Fixture', description: 'Records cloned by a caller who may not edit every field.',
  },
  objects: [Mentor, Review],
} as never);

const objects = Object.fromEntries([OBJ, 'cfp_mentor'].map((o) => [
  o, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
]));
const editor = PermissionSetSchema.parse({ name: 'cfp_editor', label: 'Editor', objects });
const clerk = PermissionSetSchema.parse({
  name: 'cfp_clerk', label: 'Clerk', objects,
  fields: {
    ...Object.fromEntries([...Object.keys(LOCKED), 'stage'].map((f) => [`${OBJ}.${f}`, { readable: true, editable: false }])),
    [`${OBJ}.secret`]: { readable: false, editable: false },
    // Locked on a row whose name is 'shut', editable on every other.
    [`${OBJ}.remark_by_name`]: { readable: true, editable: false, when: "name == 'shut'" },
  },
});
/** What everybody holds: reading, and no create. Each of the sets beside it adds its own. */
const base = PermissionSetSchema.parse({
  name: 'cfp_base', label: 'Base', objects: { [OBJ]: { allowRead: true }, cfp_mentor: { allowRead: true } },
});
/** Adds no create, and may not edit `grade`. */
const reader = PermissionSetSchema.parse({
  name: 'cfp_reader', label: 'Reader', objects: {}, fields: { [`${OBJ}.grade`]: { readable: true, editable: false } },
});

describe('POST /data/:object/:id/clone by a caller who may not edit every field', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = { editor: '', clerk: '', reader: '' };

  beforeAll(async () => {
    stack = await bootStack(fixture, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, base, editor, clerk, reader], fallbackPermissionSet: base.name,
      }),
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const [who, set] of [['editor', editor.name], ['clerk', clerk.name], ['reader', reader.name]] as const) {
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
  const stored = (id: string): Promise<Row> => ql.findOne(OBJ, { where: { id }, ...SYS });
  const count = async (): Promise<number> => (await ql.find(OBJ, { ...SYS })).length;
  const clone = async (who: keyof typeof token, id: string, body: Row = {}): Promise<{ status: number; body: any }> => {
    const res = await stack.apiAs(token[who], 'POST', `/data/${OBJ}/${id}/clone`, body as never);
    return { status: res.status, body: await res.json() };
  };

  /** The refusal of field permissions, and not some other 403. */
  const expectRefused = (res: { status: number; body: any }): void => {
    expect([res.status, res.body.error?.code ?? res.body.code], JSON.stringify(res.body)).toEqual([403, 'PERMISSION_DENIED']);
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

  // The caller who may edit the field is the control: their copy keeps the `''`.
  it.each([
    ['in a plain field', 'grade', null],
    ['in a field with a default, which the clerk\'s copy takes', 'stage', 'new'],
  ])('leaves an empty string out for the clerk alone: %s', async (_what, field, clerkCopy) => {
    const id = await seed({ name: 'blank text' });
    await ql.update(OBJ, { id, [field]: '' }, SYS);
    for (const [who, held] of [['editor', ''], ['clerk', clerkCopy]] as const) {
      const res = await clone(who, id);
      expect(res.status, `${who}: ${JSON.stringify(res.body)}`).toBe(201);
      expect(res.body.droppedFields).toBeUndefined();
      expect((await stored(res.body.id))[field] ?? null, who).toBe(held);
    }
  });

  it('keeps an empty string the clerk may edit beside one they may not, so a rule that refuses null still passes', async () => {
    const id = await seed({ name: 'rule', note: '', grade: '' });
    const res = await clone('clerk', id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const copy = await stored(res.body.id);
    expect([copy.note, copy.grade ?? null]).toEqual(['', null]);
  });

  it('judges a row-conditioned field on the copy, overrides included', async () => {
    const id = await seed({ name: 'open', remark_by_name: '', grade: '' });
    const open = await clone('clerk', id);
    expect(open.status, JSON.stringify(open.body)).toBe(201);
    expect((await stored(open.body.id)).remark_by_name, 'the row lets the clerk edit it').toBe('');
    const shut = await clone('clerk', id, { overrides: { name: 'shut' } });
    expect(shut.status, JSON.stringify(shut.body)).toBe(201);
    expect((await stored(shut.body.id)).remark_by_name ?? null).toBeNull();
  });

  it('carries a text of spaces only, so the clerk is refused; an empty text beside it is not named', async () => {
    const id = await seed({ name: 'spaces', grade: '  ', remarks: '' });
    const refused = await clone('clerk', id);
    expectRefused(refused);
    expect(JSON.stringify(refused.body)).toContain('grade');
    expect(JSON.stringify(refused.body)).not.toContain('remarks');
    const res = await clone('editor', id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await stored(res.body.id)).toMatchObject({ grade: '  ', remarks: '' });
  });

  it('gives a caller who may not create the object that refusal, whatever the text holds', async () => {
    const answers: unknown[] = [];
    for (const grade of [null, '', 'A']) {
      const id = await seed({ name: 'no create', grade });
      const before = await count();
      const res = await clone('reader', id);
      expectRefused(res);
      expect(JSON.stringify(res.body)).not.toContain('grade');
      expect(await count()).toBe(before);
      answers.push(res.body.error?.message ?? res.body.error ?? res.body.message);
    }
    expect(new Set(answers).size, JSON.stringify(answers)).toBe(1);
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
    for (const value of ['A', '', null]) {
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
