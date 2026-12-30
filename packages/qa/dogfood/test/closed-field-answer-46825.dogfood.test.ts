// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #46825: a field the caller may not use reads as closed in the caller's own
// permission answer (`GET /auth/me/permissions`), on a real boot over HTTP.
//
// A field closed by its own `requiredPermissions` leaves the definition a
// member is served, so a member's screens never draw it. A caller who may open
// Studio or Setup is served the whole definition (ADR-0106 D4), and the answer
// used to name nothing for such a field, so that caller's form, list and record
// page drew it as usable. Now the answer closes it for that caller, and a field
// computed from it too.
//
// Each person is asked at the three doors that know the field rule: the served
// definition (`/meta/object`), the answer, and the data (`/data`). The member
// and the administrator hold the SAME object grants, so what the member's
// definition leaves out is the independent reading of what the administrator's
// answer has to close.
//
// Fixtures are synthetic.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const CAPABILITY = 'clofi_view_cost';
const RATE = 'clofi_rate';
const ITEM = 'clofi_item';
const SYS = { context: { isSystem: true } } as const;

const cel = (source: string) => ({ dialect: 'cel' as const, source });

const RateObject = ObjectSchema.create({
  name: RATE,
  label: 'Rate',
  pluralLabel: 'Rates',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    daily: Field.number({ label: 'Daily', requiredPermissions: [CAPABILITY] }),
  },
});

const ItemObject = ObjectSchema.create({
  name: ITEM,
  label: 'Item',
  pluralLabel: 'Items',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    note: Field.text({ label: 'Note' }),
    // Closed by its own capability.
    cost: Field.number({ label: 'Cost', requiredPermissions: [CAPABILITY] }),
    // Computed from it on this record, through another computed field, and
    // through a reference.
    margin: Field.formula({ label: 'Margin', returnType: 'number', expression: cel('record.cost * 2.0') }),
    margin_twice: Field.formula({ label: 'Margin twice', returnType: 'number', expression: cel('record.margin * 2.0') }),
    rate: Field.lookup(RATE, { label: 'Rate' }),
    rate_daily: Field.formula({ label: 'Rate daily', returnType: 'number', expression: cel('record.rate.daily * 1.0') }),
    // Computed from an open field: never closed.
    title: Field.formula({ label: 'Title', returnType: 'text', expression: cel('record.name') }),
    // Masked for whoever lacks the capability: a served column, so not closed.
    phone: Field.text({ label: 'Phone', maskingRule: { keepHead: 1, keepTail: 1 }, requiredPermissions: [CAPABILITY] }),
    // Named by the persons' own sets below.
    write_only: Field.text({ label: 'Write only' }),
    named_open: Field.text({ label: 'Named open', requiredPermissions: [CAPABILITY] }),
  },
});

/** What a person without the capability may not use on the item. */
const CLOSED_ITEM = ['cost', 'margin', 'margin_twice', 'named_open', 'rate_daily'];

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.closed-field-answer',
    namespace: 'clofi',
    version: '0.0.0',
    type: 'app',
    name: 'Closed Field Answer Fixture',
    description: 'Two objects with capability-gated fields and fields computed from them.',
  },
  objects: [RateObject, ItemObject],
});

const objects = {
  [RATE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
  [ITEM]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
};

/** Every person's object grants, and the two field rows a set of theirs carries. */
const baseline = PermissionSetSchema.parse({
  name: 'clofi_baseline',
  label: 'Closed field baseline',
  objects,
  fields: {
    // A person may write it and not read it.
    [`${ITEM}.write_only`]: { readable: false, editable: true },
    // The set opens it; the field's own capability still closes it.
    [`${ITEM}.named_open`]: { readable: true, editable: true },
  },
});
const withCapabilities = (name: string, systemPermissions: string[]) =>
  PermissionSetSchema.parse({ name, label: name, objects: {}, systemPermissions });

/** The sets that open the design tools, one capability each, so none stands in for another. */
const DESIGNERS = {
  setup: withCapabilities('clofi_setup', ['setup.access']),
  studio: withCapabilities('clofi_studio', ['studio.access']),
  author: withCapabilities('clofi_author', ['manage_metadata']),
} as const;
const costSet = withCapabilities('clofi_cost_viewer', [CAPABILITY]);

interface Entry { readable: boolean; editable: boolean }
interface Answer {
  authenticated: boolean;
  fields: Record<string, Entry>;
  permissionSets: string[];
  systemPermissions: string[];
}

describe('[#46825] the permission answer closes a field the caller may not use', () => {
  let stack: VerifyStack;
  let ql: any;
  let itemId: string;
  const tokens: Record<string, string> = {};

  const answerOf = async (token: string): Promise<Answer> => {
    const res = await stack.apiAs(token, 'GET', '/auth/me/permissions');
    expect(res.status).toBe(200);
    return (await res.json()) as Answer;
  };
  /** The object definitions served to `token`: name -> field names. */
  const definitionsOf = async (token: string): Promise<Map<string, Set<string>>> => {
    const res = await stack.apiAs(token, 'GET', '/meta/object');
    expect(res.status).toBe(200);
    const body: any = await res.json();
    const items: any[] = body?.items ?? body?.data?.items ?? body?.data ?? body;
    return new Map(items.map((o) => [String(o.name), new Set(Object.keys(o.fields ?? {}))]));
  };
  const recordOf = async (token: string): Promise<Record<string, unknown>> => {
    const res = await stack.apiAs(token, 'GET', `/data/${ITEM}/${itemId}`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    return body.record ?? body;
  };
  /** The fields of `object` the answer says the caller may not read. */
  const closedIn = (answer: Answer, object: string): string[] =>
    Object.entries(answer.fields)
      .filter(([key, entry]) => key.startsWith(`${object}.`) && entry.readable === false)
      .map(([key]) => key.slice(object.length + 1))
      .sort();
  /** The entries of the fixture's objects; the platform's own baseline names fields of its own. */
  const fixtureEntries = (answer: Answer) =>
    Object.fromEntries(Object.entries(answer.fields).filter(([key]) => key.startsWith('clofi_')));
  const grant = async (email: string, set: string) => {
    const user = await ql.findOne('sys_user', { where: { email }, ...SYS });
    await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: set }, SYS);
  };
  const revoke = async (email: string, set: string) => {
    const user = await ql.findOne('sys_user', { where: { email }, ...SYS });
    const row = await ql.findOne('sys_user_permission_set', { where: { user_id: user.id, permission_set: set }, ...SYS });
    await ql.delete('sys_user_permission_set', { where: { id: row.id }, ...SYS });
  };
  const mail = (who: string) => `clofi-${who.toLowerCase()}@verify.test`;
  const person = async (who: string, ...sets: string[]) => {
    tokens[who] = await stack.signUp(mail(who));
    for (const set of sets) await grant(mail(who), set);
  };

  beforeAll(async () => {
    stack = await bootStack(fixture as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, ...Object.values(DESIGNERS), costSet],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    tokens.operator = await stack.signIn(); // the seeded platform administrator, who holds no app capability
    await person('member');
    await person('holder', costSet.name);
    await person('setup', DESIGNERS.setup.name);
    await person('studio', DESIGNERS.studio.name);
    await person('author', DESIGNERS.author.name);
    await person('setupHolder', DESIGNERS.setup.name, costSet.name);
    await person('changing', DESIGNERS.setup.name);
    await person('changingMember');

    const rate = await ql.insert(RATE, { name: 'Standard', daily: 40 }, SYS);
    const item = await ql.insert(
      ITEM,
      { name: 'Drill', note: 'n', cost: 12, rate: rate.id, phone: '5550001111', write_only: 'w', named_open: 'o' },
      SYS,
    );
    itemId = String(item.id);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('premise: the member\'s definition leaves the fields out, and the administrators are served them by name', async () => {
    const member = (await definitionsOf(tokens.member)).get(ITEM)!;
    const whole = [...(await definitionsOf(tokens.setupHolder)).get(ITEM)!];
    expect(whole.filter((f) => !member.has(f)).sort()).toEqual([...CLOSED_ITEM, 'write_only'].sort());
    for (const who of ['operator', 'setup', 'studio', 'author']) {
      const served = (await definitionsOf(tokens[who])).get(ITEM)!;
      for (const f of CLOSED_ITEM) expect(served.has(f), `${who} is served ${f}`).toBe(true);
      const record = await recordOf(tokens[who]);
      expect(record.name).toBe('Drill');
      for (const f of CLOSED_ITEM) expect(record, `${who} is served no value of ${f}`).not.toHaveProperty(f);
    }
  });

  it.each(['setup', 'studio', 'author'])(
    'an administrator without the capability (%s): the field and every field computed from it read as closed',
    async (who) => {
      const answer = await answerOf(tokens[who]);
      expect(answer.systemPermissions).not.toContain(CAPABILITY);
      expect(closedIn(answer, ITEM)).toEqual([...CLOSED_ITEM, 'write_only'].sort());
      for (const f of CLOSED_ITEM) {
        expect(answer.fields[`${ITEM}.${f}`], f).toEqual({ readable: false, editable: false });
      }
      expect(answer.fields[`${RATE}.daily`]).toEqual({ readable: false, editable: false });
    },
  );

  it('the platform administrator without the capability: the same fields, but for the row their View All Fields reads', async () => {
    const answer = await answerOf(tokens.operator);
    expect(answer.systemPermissions).not.toContain(CAPABILITY);
    expect(closedIn(answer, ITEM)).toEqual(CLOSED_ITEM);
    expect(closedIn(answer, RATE)).toEqual(['daily']);
  });

  it('a member without the capability is told no name their definition leaves out', async () => {
    const answer = await answerOf(tokens.member);
    // Only what their own set names. Its row opens `named_open`; the field's capability closes it.
    expect(fixtureEntries(answer)).toEqual({
      [`${ITEM}.write_only`]: { readable: false, editable: true },
      [`${ITEM}.named_open`]: { readable: false, editable: false },
    });
  });

  it('a holder is told of nothing closed but what their own set closes', async () => {
    for (const who of ['holder', 'setupHolder']) {
      expect(fixtureEntries(await answerOf(tokens[who])), who).toEqual({
        [`${ITEM}.write_only`]: { readable: false, editable: true },
        [`${ITEM}.named_open`]: { readable: true, editable: true },
      });
      const record = await recordOf(tokens[who]);
      expect(record.cost).toBe(12);
      expect(record.margin).toBe(24);
      expect(record.rate_daily).toBe(40);
    }
  });

  it('a field served masked stays a served column, and a field computed from an open one stays open', async () => {
    const { fields } = await answerOf(tokens.setup);
    expect(fields).not.toHaveProperty(`${ITEM}.phone`);
    expect(fields).not.toHaveProperty(`${ITEM}.title`);
    expect((await recordOf(tokens.setup)).phone).toMatch(/^5.*1$/);
  });

  it('a field the caller may write and not read keeps its write, and the write is accepted', async () => {
    const { fields } = await answerOf(tokens.setup);
    expect(fields[`${ITEM}.write_only`]).toEqual({ readable: false, editable: true });
    const written = await stack.apiAs(tokens.setup, 'PATCH', `/data/${ITEM}/${itemId}`, { write_only: 'w2' });
    expect(written.status).toBe(200);
    // The control: a write of a field the answer closes is refused.
    for (const f of ['cost', 'named_open']) {
      const refused = await stack.apiAs(tokens.setup, 'PATCH', `/data/${ITEM}/${itemId}`, { [f]: 1 });
      expect(refused.status, f).toBe(403);
      expect(((await refused.json()) as any)?.code ?? '', f).toBe('PERMISSION_DENIED');
    }
  });

  it('an anonymous caller is answered as signed out, with no field named', async () => {
    const res = await stack.api('/auth/me/permissions');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ authenticated: false });
  });

  it('agreement: over every object, the answer closes for an administrator what a member\'s definition leaves out', async () => {
    const whole = await definitionsOf(tokens.setup);
    const memberDefinitions = await definitionsOf(tokens.member);
    const answer = await answerOf(tokens.setup);
    let compared = 0;
    let closed = 0;
    for (const [object, served] of memberDefinitions) {
      const names = whole.get(object);
      expect(names, `${object} is served to the administrator`).toBeTruthy();
      const left = [...names!].filter((f) => !served.has(f)).sort();
      expect(closedIn(answer, object), object).toEqual(left);
      compared += 1;
      closed += left.length;
    }
    // Vacuity guard: the fixture's two objects and platform ones, and the fixture's closed fields.
    expect(compared).toBeGreaterThan(2);
    expect(closed).toBeGreaterThanOrEqual(CLOSED_ITEM.length + 2);
  });

  it('agreement: no person\'s answer opens a field their definition leaves out, or closes one their record carries', async () => {
    for (const who of ['member', 'holder', 'setup', 'studio', 'author', 'setupHolder', 'operator']) {
      const answer = await answerOf(tokens[who]);
      const served = (await definitionsOf(tokens[who])).get(ITEM)!;
      const record = await recordOf(tokens[who]);
      for (const [key, entry] of Object.entries(answer.fields)) {
        if (!key.startsWith(`${ITEM}.`)) continue;
        const field = key.slice(ITEM.length + 1);
        if (entry.readable) expect(served.has(field), `${who} ${field}`).toBe(true);
        else expect(record, `${who} ${field}`).not.toHaveProperty(field);
      }
    }
  });

  it('a capability granted or taken away moves the answer and the definition with the next read', async () => {
    const readings = async () => ({
      administrator: closedIn(await answerOf(tokens.changing), ITEM),
      member: (await definitionsOf(tokens.changingMember)).get(ITEM)!.has('cost'),
    });
    const without = { administrator: [...CLOSED_ITEM, 'write_only'].sort(), member: false };
    expect(await readings()).toEqual(without);
    for (const who of ['changing', 'changingMember']) await grant(mail(who), costSet.name);
    expect(await readings()).toEqual({ administrator: ['write_only'], member: true });
    for (const who of ['changing', 'changingMember']) await revoke(mail(who), costSet.name);
    expect(await readings()).toEqual(without);
  });
});
