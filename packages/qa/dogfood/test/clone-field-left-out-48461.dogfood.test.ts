// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `POST /data/:object/:id/clone` on an object with fields that declare
// `clone: false`, end to end over HTTP (#48461): the copy starts on them as a
// new record does, so a source whose value a rule refuses today can be copied.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const SYS = { context: { isSystem: true } } as const;
type Row = Record<string, any>;

/** A rule that refuses an old `asked_on` on a new record, as the support desk has it. */
const notOld = (name: string) => ({
  name, type: 'script' as const, severity: 'error' as const, message: 'Asked too long ago.',
  condition: 'record.asked_on != null && record.asked_on < daysAgo(30)', events: ['insert' as const],
});
const fields = (clone: false | undefined) => ({
  name: Field.text({ label: 'Name' }),
  asked_on: Field.date({ label: 'Asked On', ...(clone === false ? { clone } : {}) }),
  source: Field.select(['mail', 'phone'], { label: 'Source', defaultValue: 'mail', ...(clone === false ? { clone } : {}) }),
});
const Ticket = ObjectSchema.create({
  name: 'clo_ticket', label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'public_read_write',
  fields: fields(false), validations: [notOld('ticket_recent')],
});
const Plain = ObjectSchema.create({
  name: 'clo_plain', label: 'Plain', pluralLabel: 'Plains', sharingModel: 'public_read_write',
  fields: fields(undefined), validations: [notOld('plain_recent')],
});
const Strict = ObjectSchema.create({
  name: 'clo_strict', label: 'Strict', pluralLabel: 'Stricts', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }), reason: Field.text({ label: 'Reason', required: true, clone: false }) },
});
const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.clone-field-left-out', namespace: 'clo', version: '0.0.0', type: 'app',
    name: 'Clone Field Left Out Fixture', description: 'Records with fields a copy does not take.',
  },
  objects: [Ticket, Plain, Strict],
} as never);

describe('POST /data/:object/:id/clone and fields that declare `clone: false`', () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';

  beforeAll(async () => {
    stack = await bootStack(fixture);
    ql = await stack.kernel.getServiceAsync('objectql');
    token = await stack.signIn();
  }, 120_000);
  afterAll(async () => { await stack?.stop(); });

  /** A source whose `asked_on` was fine when it was written and is refused now. */
  const seed = async (object: string): Promise<string> => {
    const { id } = await ql.insert(object, { name: 'old', source: 'phone' }, SYS);
    await ql.update(object, { id, asked_on: '2020-01-15' }, SYS);
    return id;
  };
  const clone = async (object: string, id: string, body: Row = {}): Promise<{ status: number; body: any }> => {
    const res = await stack.apiAs(token, 'POST', `/data/${object}/${id}/clone`, body as never);
    return { status: res.status, body: await res.json() };
  };

  it('copies the record without them: empty, or with the default', async () => {
    const res = await clone('clo_ticket', await seed('clo_ticket'));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const copy = await ql.findOne('clo_ticket', { where: { id: res.body.id }, ...SYS });
    expect([copy.name, copy.asked_on ?? null, copy.source]).toEqual(['old', null, 'mail']);
    expect(res.body).not.toHaveProperty('droppedFields');
  });

  it('takes what `overrides` gives them, which is validated', async () => {
    const id = await seed('clo_ticket');
    const given = await clone('clo_ticket', id, { overrides: { source: 'phone' } });
    expect([given.status, given.body.record?.source]).toEqual([201, 'phone']);
    expect((await clone('clo_ticket', id, { overrides: { asked_on: '2020-01-15' } })).status).toBe(400);
  });

  it('CONTROL: without the setting the same source is refused by the rule, and a copy holds the value', async () => {
    expect((await clone('clo_plain', await seed('clo_plain'))).status).toBe(400);
    const { id } = await ql.insert('clo_plain', { name: 'fresh', source: 'phone' }, SYS);
    expect((await clone('clo_plain', id)).body.record?.source).toBe('phone');
  });

  it('a required one without a default is asked of `overrides`', async () => {
    const { id } = await ql.insert('clo_strict', { name: 's', reason: 'once' }, SYS);
    const bare = await clone('clo_strict', id);
    expect([bare.status, bare.body.error?.code ?? bare.body.code], JSON.stringify(bare.body)).toEqual([400, 'VALIDATION_FAILED']);
    expect((await clone('clo_strict', id, { overrides: { reason: 'again' } })).status).toBe(201);
  });
});
