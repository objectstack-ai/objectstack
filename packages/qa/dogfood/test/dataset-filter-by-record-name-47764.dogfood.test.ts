// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47764] `query_dataset` filtered by the NAME of a department or a person,
// over the live `/mcp` transport: real SecurityPlugin, real MCP plugin, SQLite.
//
// THE DEFECT, measured here before the fix: a filter compares the id a lookup
// stores, so `{ department: '销售部' }` answered one row, 0, and its
// `sourceLine` repeated the filter. Nothing said that the name was not
// understood, while the grouped answer shows that very name as the value.
//
// WHAT IS PINNED:
//   1. a name on a lookup dimension, and on dimensions reached through a
//      relationship (`employee.department`, `owner_id.primary_business_unit_id`),
//      is noted with the id of the one record it names; the figure is the one
//      the filter as sent gives, and the id offered answers the real figure;
//   2. SECURITY: for a record the member cannot read, its id, its name and a
//      made-up value get one note, word for word; so for an object the member
//      may not read at all; and a name the member may not read offers no id;
//   3. an id the caller can read, and no value at all, get no note.
//
// CONTROL: the hidden record is there at rest, and rows hold its id.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const MEMBER = 'rfn-member@verify.test';
const SALES = '销售部';

const named = (name: string, label: string, fields: Record<string, unknown> = {}) => ObjectSchema.create({
  name, label, pluralLabel: label, sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), ...fields },
} as never);

const app = defineStack({
  manifest: { id: 'com.dogfood.record-name-filter', namespace: 'rfn', version: '0.0.0', type: 'app', name: 'Record name filter' },
  objects: [
    named('rfn_department', 'Department', { hidden: Field.boolean({ label: 'Hidden' }) }),
    named('rfn_vault', 'Vault'),
    named('rfn_client', 'Client'),
    named('rfn_employee', 'Employee', { department: Field.lookup('rfn_department', { label: 'Department' }) }),
    named('rfn_expense', 'Expense', {
      amount: Field.number({ label: 'Amount' }),
      unit: Field.lookup('rfn_department', { label: 'Unit' }),
      employee: Field.lookup('rfn_employee', { label: 'Employee' }),
      vault: Field.lookup('rfn_vault', { label: 'Vault' }),
      client: Field.lookup('rfn_client', { label: 'Client' }),
    }),
  ],
  datasets: [{
    name: 'rfn_spend', label: 'Spend', object: 'rfn_expense', include: ['employee', 'owner_id'],
    dimensions: [
      { name: 'unit', label: 'Unit', field: 'unit', type: 'lookup' },
      { name: 'department', label: 'Department', field: 'employee.department', type: 'lookup' },
      { name: 'person', label: 'Person', field: 'owner_id', type: 'lookup' },
      { name: 'home_unit', label: 'Home unit', field: 'owner_id.primary_business_unit_id', type: 'lookup' },
      { name: 'vault', label: 'Vault', field: 'vault', type: 'lookup' },
      { name: 'client', label: 'Client', field: 'client', type: 'lookup' },
    ],
    measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }],
  }],
} as never);

/** Reads all but vaults; hidden departments are out of sight, and so is a client's name. */
const memberSet = PermissionSetSchema.parse({
  name: 'rfn_member',
  label: 'Record name filter: a member',
  objects: Object.fromEntries(['rfn_department', 'rfn_client', 'rfn_employee', 'rfn_expense']
    .map((object) => [object, { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false }])),
  fields: { 'rfn_client.name': { readable: false, editable: false } },
  rowLevelSecurity: [{ name: 'rfn_hidden', object: 'rfn_department', operation: 'select', using: 'record.hidden != true' }],
});

describe('[#47764] query_dataset says that a filter value is no record the caller can read', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let member: string;
  const id: Record<string, string> = {};

  const ask = async (token: string, runtimeFilter: Record<string, unknown>) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'query_dataset', arguments: { datasetName: 'rfn_spend', selection: { measures: ['total'], runtimeFilter } } },
      }),
    });
    const rpc: any = await res.json();
    const text = String(rpc.result?.content?.[0]?.text ?? JSON.stringify(rpc.error));
    expect(rpc.result?.isError === true, text).toBe(false);
    const answer = JSON.parse(text);
    return { total: answer.rows[0].total as number, note: answer.notAnOption, sentence: answer.ifNotAnOption as string | undefined };
  };

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, memberSet],
        fallbackPermissionSet: memberSet.name,
      }),
      extraPlugins: [new MCPServerPlugin()],
    });
    admin = await stack.signIn();
    member = await stack.signUp(MEMBER);
    ql = await stack.kernel.getServiceAsync('objectql');
    const insert = async (key: string, object: string, record: Record<string, unknown>) => {
      id[key] = String((await ql.insert(object, record, SYS)).id);
    };
    id.owner = String((await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, ...SYS })).id);
    await insert('sales', 'rfn_department', { name: SALES });
    await insert('twin1', 'rfn_department', { name: 'Twin' });
    await insert('twin2', 'rfn_department', { name: 'Twin' });
    await insert('hidden', 'rfn_department', { name: 'Night shift', hidden: true });
    await insert('vault', 'rfn_vault', { name: 'North vault' });
    await insert('client', 'rfn_client', { name: 'Acme' });
    await insert('employee', 'rfn_employee', { name: '林晓', department: id.sales });
    await insert('home', 'sys_business_unit', { name: 'Home unit 7', kind: 'department' });
    await ql.update('sys_user', { id: id.owner, primary_business_unit_id: id.home }, SYS);
    await insert('paid', 'rfn_expense', {
      name: 'Flight', amount: 10, unit: id.sales, employee: id.employee, vault: id.vault, client: id.client, owner_id: id.owner,
    });
    await insert('other', 'rfn_expense', { name: 'Taxi', amount: 5, unit: id.hidden, owner_id: id.owner });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('a name on a lookup dimension, and through a relationship, is noted with the id it names, and that id answers', async () => {
    const cases = [
      ['unit', SALES, 'sales', 'rfn_department', 10],
      ['department', SALES, 'sales', 'rfn_department', 10],
      ['employee.department', SALES, 'sales', 'rfn_department', 10],
      ['home_unit', 'Home unit 7', 'home', 'sys_business_unit', 15],
    ] as const;
    for (const [field, name, record, reference, total] of cases) {
      const byName = await ask(admin, { [field]: name });
      expect([byName.total, byName.note], field).toEqual([0, [{ field, values: [{ value: name, storedValue: id[record] }], reference }]]);
      expect(byName.sentence, field).toContain('you can read no record with the value sent as its id');
      const byId = await ask(admin, { [field]: id[record] });
      expect([byId.total, byId.note, byId.sentence], field).toEqual([total, undefined, undefined]);
    }
    // Negated, a name keeps every row: too high, not zero.
    expect(await ask(admin, { unit: { $ne: SALES } })).toMatchObject({ total: 15, note: [{ field: 'unit', values: [{ storedValue: id.sales }] }] });
    // Two records of one name: no id is chosen.
    expect((await ask(admin, { unit: 'Twin' })).note).toEqual([{ field: 'unit', values: [{ value: 'Twin' }], reference: 'rfn_department' }]);
    expect((await ask(admin, { person: 'nobody' })).note).toEqual([{ field: 'person', values: [{ value: 'nobody' }], reference: 'sys_user' }]);
    // The caller's own id, as a token, is no value to judge.
    expect((await ask(admin, { person: '{current_user_id}' })).note).toBeUndefined();
  });

  it('SECURITY: the id of a record the member cannot read, its name and a made-up value get the same note', async () => {
    expect((await ql.findOne('rfn_department', { where: { id: id.hidden }, ...SYS }))?.name, 'the record is there at rest').toBe('Night shift');
    for (const [field, hiddenId, hiddenName] of [
      ['unit', id.hidden, 'Night shift'],
      ['department', id.hidden, 'Night shift'],
      // The member may not read vaults at all.
      ['vault', id.vault, 'North vault'],
    ]) {
      const notes = [];
      for (const value of [hiddenId, hiddenName, 'made_up_value']) {
        const { note, sentence } = await ask(member, { [field]: value });
        notes.push(JSON.stringify({ note, sentence }).replaceAll(value, 'VALUE'));
      }
      expect(notes[0], field).toContain('"value":"VALUE"');
      expect(notes[0], field).not.toContain('storedValue":');
      expect(new Set(notes).size, notes.join('\n')).toBe(1);
    }
    // The same member is told the id of a department they can read, and a client's name they cannot read offers none.
    expect((await ask(member, { unit: SALES })).note).toEqual([{ field: 'unit', values: [{ value: SALES, storedValue: id.sales }], reference: 'rfn_department' }]);
    expect((await ask(member, { client: 'Acme' })).note).toEqual([{ field: 'client', values: [{ value: 'Acme' }], reference: 'rfn_client' }]);
    expect((await ask(member, { client: id.client })).note).toBeUndefined();
  });
});
