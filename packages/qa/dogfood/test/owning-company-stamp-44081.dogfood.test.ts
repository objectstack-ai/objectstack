// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44081, ADR-0117] A new record names the company it belongs to, on a real
// boot: records are created by signed-in people over REST and the mark is read
// back from storage.
//
// ## The scene
//
//   Group (company, top)          Solo (company, top, the only company of its tree)
//   ├─ Finance (department)       └─ Workshop (department)
//   ├─ East (company)
//   │  └─ East sales (department)
//   └─ South (company)
//      └─ South sales (department)
//
// One person per department, and one with no department at all. The sales
// objects are a small quote-to-invoice chain: an account the whole group uses,
// its contacts, opportunities, quotes with lines, orders and invoices. A quote,
// an order and an invoice declare their source document
// (`owningCompany.inheritFrom`); a contact and a quote line declare
// nothing and are the details of one master.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const COLUMN = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;

const ACCOUNT = 'ocs_account';
const CONTACT = 'ocs_contact';
const OPPORTUNITY = 'ocs_opportunity';
const QUOTE = 'ocs_quote';
const QUOTE_LINE = 'ocs_quote_line';
const ORDER = 'ocs_order';
const INVOICE = 'ocs_invoice';

const name = () => Field.text({ label: 'Name', required: true });
const account = () => Field.masterDetail(ACCOUNT, { label: 'Account', required: true });
const object = (
  id: string,
  label: string,
  fields: Record<string, unknown>,
  owningCompany?: { inheritFrom: string[] },
) => ObjectSchema.create({
  name: id,
  label,
  pluralLabel: `${label}s`,
  sharingModel: 'public_read_write',
  fields: { name: name(), ...fields } as never,
  ...(owningCompany ? { owningCompany } : {}),
});

const objects = [
  object(ACCOUNT, 'Account', {}),
  object(CONTACT, 'Contact', { account: account() }),
  object(OPPORTUNITY, 'Opportunity', { account: Field.lookup(ACCOUNT, { label: 'Account' }) }),
  object(QUOTE, 'Quote', {
    account: account(),
    opportunity: Field.lookup(OPPORTUNITY, { label: 'Opportunity' }),
  }, { inheritFrom: ['opportunity'] }),
  object(QUOTE_LINE, 'Quote line', { quote: Field.masterDetail(QUOTE, { label: 'Quote', required: true }) }),
  object(ORDER, 'Order', {
    account: account(),
    quote: Field.lookup(QUOTE, { label: 'Quote' }),
  }, { inheritFrom: ['quote'] }),
  object(INVOICE, 'Invoice', {
    account: account(),
    order: Field.lookup(ORDER, { label: 'Order' }),
  }, { inheritFrom: ['order'] }),
];

const app = defineStack({
  manifest: {
    id: 'com.dogfood.owning-company-stamp',
    namespace: 'ocs',
    version: '0.0.0',
    type: 'app',
    name: 'Owning Company Fixture',
    description: 'A quote-to-invoice chain in a group of two companies.',
  },
  objects,
});

const baseline = PermissionSetSchema.parse({
  name: 'ocs_baseline',
  label: 'OCS baseline',
  objects: Object.fromEntries(
    objects.map((o) => [o.name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }]),
  ),
});

/** Changes every record of the organization, so names any company. Who does not: `name-only-reached-company-46272.dogfood.test.ts`. */
const everywhere = PermissionSetSchema.parse({
  name: 'ocs_everywhere',
  label: 'OCS everywhere',
  objects: { [OPPORTUNITY]: { allowRead: true, allowCreate: true, allowEdit: true, writeScope: 'org' } },
});

/** Each unit: its id, its kind and the unit above it. */
const UNITS = [
  { id: 'ocs_group', kind: 'company', parent: null },
  { id: 'ocs_finance', kind: 'department', parent: 'ocs_group' },
  { id: 'ocs_east', kind: 'company', parent: 'ocs_group' },
  { id: 'ocs_east_sales', kind: 'department', parent: 'ocs_east' },
  { id: 'ocs_south', kind: 'company', parent: 'ocs_group' },
  { id: 'ocs_south_sales', kind: 'department', parent: 'ocs_south' },
  { id: 'ocs_solo', kind: 'company', parent: null },
  { id: 'ocs_workshop', kind: 'department', parent: 'ocs_solo' },
] as const;

/** Each person and their primary department. */
const PEOPLE = {
  zhang: 'ocs_east_sales',
  chen: 'ocs_south_sales',
  wang: 'ocs_east_sales',
  accountant: 'ocs_finance',
  smith: 'ocs_workshop',
  nomad: undefined,
} as const;
type Person = keyof typeof PEOPLE;

describe('[#44081] a new record names the company it belongs to', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = {} as Record<Person, string>;
  const userId = {} as Record<Person, string>;
  let groupAccount = '';

  const stored = async (id: string, of: string) => {
    const row = await ql.findOne(of, { where: { id }, ...SYS });
    expect(row, `${of} ${id} is stored`).toBeTruthy();
    return row as Record<string, unknown>;
  };
  /** The mark at rest: the unit's id, or `null` where the column is empty. */
  const markOf = async (of: string, id: string) => (await stored(id, of))[COLUMN] ?? null;

  const post = (who: Person, of: string, body: Record<string, unknown>) =>
    stack.apiAs(token[who], 'POST', `/data/${of}`, { name: `${of} by ${who}`, ...body });
  /** Create over REST as `who`, and answer the new record's id. */
  const create = async (who: Person, of: string, body: Record<string, unknown> = {}) => {
    const res = await post(who, of, body);
    const answer = (await res.json()) as { id?: string; record?: { id?: string } };
    expect(res.status, JSON.stringify(answer)).toBe(201);
    return String(answer.id ?? answer.record?.id ?? '');
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, everywhere],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');

    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('ocs-first@verify.test');
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const email = `ocs-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      userId[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS }))?.id ?? '');
      expect(userId[who]).not.toBe('');
    }
    await ql.insert('sys_user_permission_set', { user_id: userId.wang, permission_set: everywhere.name }, SYS);

    let organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
    if (!organization) {
      organization = 'ocs_org';
      await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'ocs-group' }, SYS);
    }
    for (const unit of UNITS) {
      await ql.insert('sys_business_unit', {
        id: unit.id, name: unit.id, kind: unit.kind, active: true, organization_id: organization,
        ...(unit.parent ? { parent_business_unit_id: unit.parent } : {}),
      }, SYS);
    }
    for (const who of Object.keys(PEOPLE) as Person[]) {
      const unit = PEOPLE[who];
      if (unit) await ql.insert('sys_business_unit_member', { user_id: userId[who], business_unit_id: unit, is_primary: true }, SYS);
    }

    groupAccount = await create('zhang', ACCOUNT);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('the owner\'s company, and from there the documents made out of the record', async () => {
    const opportunity = await create('zhang', OPPORTUNITY, { account: groupAccount });
    expect((await stored(opportunity, OPPORTUNITY)).owner_id).toBe(userId.zhang);
    expect(await markOf(OPPORTUNITY, opportunity)).toBe('ocs_east');

    const quote = await create('zhang', QUOTE, { account: groupAccount, opportunity });
    expect(await markOf(QUOTE, quote)).toBe('ocs_east');
    const line = await create('zhang', QUOTE_LINE, { quote });
    expect(await markOf(QUOTE_LINE, line)).toBe('ocs_east');
  });

  it('a quote saved with its lines reads the units and the quote once for all the lines', async () => {
    const driver = ql.getDriverForObject('sys_business_unit');
    const save = async (lines: number) => {
      const find = vi.spyOn(driver, 'find');
      try {
        const res = await stack.apiAs(token.zhang, 'POST', '/batch', {
          operations: [
            { object: QUOTE, action: 'create', data: { name: 'q', account: groupAccount } },
            ...Array.from({ length: lines }, (_, i) => ({ object: QUOTE_LINE, action: 'create', data: { name: `l${i}`, quote: { $ref: 0 } } })),
          ],
        });
        const answer = (await res.json()) as { results: Array<{ id: string }> };
        expect(res.status, JSON.stringify(answer)).toBe(200);
        for (const line of answer.results.slice(1)) expect(await markOf(QUOTE_LINE, String(line.id))).toBe('ocs_east');
        const asked = find.mock.calls.filter(([, query]) => ['kind', 'parent_business_unit_id', 'primary_business_unit_id', COLUMN]
          .some((column) => (query as { fields?: string[] })?.fields?.includes(column)));
        return { transactions: new Set(asked.map(([, , options]) => typeof (options as any)?.transaction)), asked: asked.map(([of]) => of) };
      } finally {
        find.mockRestore();
      }
    };
    const one = await save(1);
    expect(one.transactions).toEqual(new Set(['function']));
    expect(one.asked).toContain('sys_business_unit');
    expect((await save(10)).asked).toEqual(one.asked);
  });

  it('an account the group shares keeps its company; its quotes take the seller\'s, its contacts take the account\'s', async () => {
    expect(await markOf(ACCOUNT, groupAccount)).toBe('ocs_east');
    expect(await markOf(QUOTE, await create('zhang', QUOTE, { account: groupAccount }))).toBe('ocs_east');
    expect(await markOf(QUOTE, await create('chen', QUOTE, { account: groupAccount }))).toBe('ocs_south');
    expect(await markOf(CONTACT, await create('chen', CONTACT, { account: groupAccount }))).toBe('ocs_east');
  });

  it('an invoice the head office makes from an order takes the order\'s company', async () => {
    const order = await create('chen', ORDER, { account: groupAccount });
    expect(await markOf(ORDER, order)).toBe('ocs_south');
    const invoice = await create('accountant', INVOICE, { account: groupAccount, order });
    expect(await markOf(INVOICE, invoice)).toBe('ocs_south');
  });

  it('no company above the person: the column stays empty', async () => {
    expect(await markOf(OPPORTUNITY, await create('nomad', OPPORTUNITY))).toBeNull();
    // Finance sits right under a top unit of kind company that has companies below it.
    expect(await markOf(OPPORTUNITY, await create('accountant', OPPORTUNITY))).toBeNull();
    expect(await markOf(INVOICE, await create('accountant', INVOICE, { account: groupAccount }))).toBeNull();
  });

  it('a top unit that is the only company of its tree is a company like any other', async () => {
    expect(await markOf(OPPORTUNITY, await create('smith', OPPORTUNITY))).toBe('ocs_solo');
  });

  it('changing the owner, the source document or the person\'s department leaves the mark as it is', async () => {
    const eastern = await create('zhang', OPPORTUNITY);
    const southern = await create('chen', OPPORTUNITY);
    const quote = await create('zhang', QUOTE, { account: groupAccount, opportunity: eastern });

    const patched = await stack.apiAs(token.zhang, 'PATCH', `/data/${QUOTE}/${quote}`, { opportunity: southern });
    expect(patched.status).toBe(200);
    expect((await stored(quote, QUOTE)).opportunity).toBe(southern);
    expect(await markOf(QUOTE, quote)).toBe('ocs_east');

    await ql.update(OPPORTUNITY, { id: eastern, owner_id: userId.chen }, SYS);
    expect((await stored(eastern, OPPORTUNITY)).owner_id).toBe(userId.chen);
    expect(await markOf(OPPORTUNITY, eastern)).toBe('ocs_east');

    const membership = await ql.findOne('sys_business_unit_member', { where: { user_id: userId.zhang }, ...SYS });
    await ql.update('sys_business_unit_member', { id: membership.id, is_primary: false }, SYS);
    try {
      expect(await markOf(OPPORTUNITY, eastern)).toBe('ocs_east');
      // Without a primary department, the same person's next record has no company.
      expect(await markOf(OPPORTUNITY, await create('zhang', OPPORTUNITY))).toBeNull();
    } finally {
      await ql.update('sys_business_unit_member', { id: membership.id, is_primary: true }, SYS);
    }
  });

  it('a company named on the new record wins; the top unit, a department and an unknown unit are refused', async () => {
    const chosen = await create('wang', OPPORTUNITY, { [COLUMN]: 'ocs_south' });
    expect(await markOf(OPPORTUNITY, chosen)).toBe('ocs_south');

    for (const unit of ['ocs_group', 'ocs_east_sales', 'ocs_nowhere']) {
      const before = await ql.count(OPPORTUNITY, SYS);
      const res = await post('wang', OPPORTUNITY, { [COLUMN]: unit });
      const text = await res.text();
      expect(res.status, text).toBe(400);
      expect(text).toContain(COLUMN);
      expect(await ql.count(OPPORTUNITY, SYS)).toBe(before);
    }
  });
});

describe('[#44081] a database made before the column existed', () => {
  it('gets the column at the next start: old records read empty, a new one names its company', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dogfood-44081-'));
    const databaseFile = join(dir, 'app.db');
    const columnQuery = `SELECT name FROM pragma_table_info('${ACCOUNT}')`;
    // The stack's driver (sqlite-wasm) keeps the database in memory and writes the file behind each
    // statement, so the file is current only once the stack has stopped. A running stack is asked itself.
    const columnsInFile = () => {
      const db = new DatabaseSync(databaseFile);
      try {
        return (db.prepare(columnQuery).all() as Array<{ name: string }>).map((c) => c.name);
      } finally {
        db.close();
      }
    };
    const columnsOf = async (ql: any) =>
      ((await ql.getDriverForObject(ACCOUNT).execute(columnQuery)) as Array<{ name: string }>).map((c) => c.name);
    const boot = async () => {
      const stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], { databaseFile });
      return { stack, ql: (await stack.kernel.getServiceAsync('objectql')) as any };
    };
    let running: VerifyStack | undefined;
    try {
      const first = await boot();
      running = first.stack;
      await first.ql.insert('sys_business_unit', { id: 'ocs_only', name: 'Only', kind: 'company', active: true }, SYS);
      const old = await first.ql.insert(ACCOUNT, { name: 'old' }, SYS);
      await first.stack.stop();
      running = undefined;

      // What the release before this column left behind.
      const db = new DatabaseSync(databaseFile);
      db.exec(`ALTER TABLE ${ACCOUNT} DROP COLUMN ${COLUMN}`);
      db.close();
      expect(columnsInFile()).not.toContain(COLUMN);

      const second = await boot();
      running = second.stack;
      expect(await columnsOf(second.ql)).toContain(COLUMN);
      const row = await second.ql.findOne(ACCOUNT, { where: { id: old.id }, ...SYS });
      expect(row).toMatchObject({ name: 'old', [COLUMN]: null });
      const made = await second.ql.insert(ACCOUNT, { name: 'new', [COLUMN]: 'ocs_only' }, SYS);
      expect((await second.ql.findOne(ACCOUNT, { where: { id: made.id }, ...SYS }))[COLUMN]).toBe('ocs_only');

      await second.stack.stop();
      running = undefined;
      expect(columnsInFile()).toContain(COLUMN);
    } finally {
      await running?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
