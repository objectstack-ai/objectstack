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
//   3. an id the caller can read, and no value at all, get no note;
//   4. [#47902] `query_records` and `aggregate_records` give the note
//      `query_dataset` gives, word for word, on the HTTP and the stdio door, and
//      hold the same line on a hidden record;
//   5. [#47902] so does the preview of `delete_records`, and it deletes nothing;
//   6. [#48317] `{current_user_id}` on a field that holds an employee record is
//      noted as the login id written out is, on every tool and both doors, and a
//      field that holds the login stays without a note, for a caller with no
//      grant on the user object too.
//
// CONTROL: the hidden record is there at rest, and rows hold its id.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin, type MCPServerRuntime } from '@objectstack/mcp';
import type { PluginContext } from '@objectstack/core';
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
    named('rfn_employee', 'Employee', { department: Field.lookup('rfn_department', { label: 'Department' }), user: Field.user({ label: 'User' }) }),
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
      { name: 'claimant', label: 'Claimant', field: 'employee', type: 'lookup' },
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
  const stdioPlugins: MCPServerPlugin[] = [];

  type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;
  /** A tool's answer; of an unconfirmed `delete_records`, the preview beside its refusal. */
  const answerOf = (rpc: any, tool: string) => {
    const text = String(rpc.result?.content?.[0]?.text ?? JSON.stringify(rpc.error));
    const previews = tool === 'delete_records';
    expect(rpc.result?.isError === true, text).toBe(previews);
    const answer = JSON.parse(text);
    if (!previews) return answer;
    expect(answer.error.code, text).toBe('ACTION_CONFIRMATION_REQUIRED');
    return answer.preview;
  };
  const overHttp = (token: string): Call => async (name, args) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return answerOf(await res.json(), name);
  };
  /** The stdio door as the person `token` signs in as: its own plugin over this kernel's services, on an in-process transport. */
  const overStdio = async (token: string): Promise<Call> => {
    const minted: any = await (await stack.apiAs(token, 'POST', '/keys', { name: 'record-name-filter' })).json();
    const local = new Map<string, unknown>();
    const register = (name: string, service: unknown) => { local.set(name, service); };
    const ctx = {
      registerService: register,
      replaceService: register,
      getService: (name: string) => local.get(name) ?? stack.kernel.getService<unknown>(name),
      hook: () => {},
      trigger: async () => {},
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      getKernel: () => stack.kernel,
    } as unknown as PluginContext;
    vi.stubEnv('OS_MCP_STDIO_API_KEY', String(minted.data.key));
    const plugin = new MCPServerPlugin({ autoStart: true });
    await plugin.init(ctx);
    const runtime = local.get('mcp') as MCPServerRuntime;
    // `start()` would claim this process's own stdin and stdout.
    vi.spyOn(runtime, 'start').mockResolvedValue(undefined);
    await plugin.start(ctx);
    stdioPlugins.push(plugin);
    vi.unstubAllEnvs();
    const waiting = new Map<number, (frame: unknown) => void>();
    const transport: any = {
      async start() {},
      async close() {},
      async send(frame: any) { waiting.get(frame?.id)?.(frame); },
    };
    await runtime.server.connect(transport);
    let next = 1;
    const rpc = (method: string, params: unknown) => new Promise<any>((resolve) => {
      waiting.set(next, resolve);
      transport.onmessage({ jsonrpc: '2.0', id: next++, method, params });
    });
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'record-name-filter', version: '0.0.0' } });
    transport.onmessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return async (name, args) => answerOf(await rpc('tools/call', { name, arguments: args }), name);
  };

  const ask = async (token: string, runtimeFilter: Record<string, unknown>) => {
    const answer = await overHttp(token)('query_dataset', { datasetName: 'rfn_spend', selection: { measures: ['total'], runtimeFilter } });
    return { total: answer.rows[0].total as number, note: answer.notAnOption, sentence: answer.ifNotAnOption as string | undefined };
  };
  /** One expense filter on each object tool: the figure, and the note beside it. */
  const askObjectTools = async (call: Call, where: Record<string, unknown>) => {
    const records = await call('query_records', { objectName: 'rfn_expense', where });
    const groups = await call('aggregate_records', { objectName: 'rfn_expense', where, aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }] });
    const noteOf = (answer: any) => ({ note: answer.notAnOption, sentence: answer.ifNotAnOption as string | undefined });
    return [
      { tool: 'query_records', total: records.records.reduce((sum: number, row: any) => sum + row.amount, 0), ...noteOf(records) },
      { tool: 'aggregate_records', total: groups.rows[0].total ?? 0, ...noteOf(groups) },
    ];
  };
  const doorsOf = async (token: string) => [['HTTP', overHttp(token)], ['stdio', await overStdio(token)]] as const;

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
    await insert('employee', 'rfn_employee', { name: '林晓', department: id.sales, user: id.owner });
    await insert('home', 'sys_business_unit', { name: 'Home unit 7', kind: 'department' });
    await ql.update('sys_user', { id: id.owner, primary_business_unit_id: id.home }, SYS);
    await insert('paid', 'rfn_expense', {
      name: 'Flight', amount: 10, unit: id.sales, employee: id.employee, vault: id.vault, client: id.client, owner_id: id.owner,
    });
    await insert('other', 'rfn_expense', { name: 'Taxi', amount: 5, unit: id.hidden, owner_id: id.owner });
  }, 300_000);

  afterAll(async () => {
    for (const plugin of stdioPlugins) await plugin.destroy().catch(() => {});
    vi.restoreAllMocks();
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
    // The caller's own id, as a token, on a field that holds the login.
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

  it('[#47902] query_records and aggregate_records give the note query_dataset gives, on both doors, and that id answers', async () => {
    const dataset = await ask(admin, { unit: SALES });
    for (const [door, call] of await doorsOf(admin)) {
      for (const answer of await askObjectTools(call, { unit: SALES })) {
        expect(answer, door).toEqual({ tool: answer.tool, total: 0, note: dataset.note, sentence: dataset.sentence });
      }
      for (const [where, total, note] of [
        [{ unit: id.sales }, 10, undefined],
        // Negated, a name keeps every row.
        [{ unit: { $ne: SALES } }, 15, dataset.note],
        [{ unit: 'Twin' }, 0, [{ field: 'unit', values: [{ value: 'Twin' }], reference: 'rfn_department' }]],
        // The related record's own field: answered right, and not noted.
        [{ unit: { name: SALES } }, 10, undefined],
        [{ owner_id: '{current_user_id}' }, 15, undefined],
        [{ name: 'Flight' }, 10, undefined],
      ] as const) {
        for (const answer of await askObjectTools(call, where)) {
          expect([answer.total, answer.note], `${door} ${answer.tool} ${JSON.stringify(where)}`).toEqual([total, note]);
        }
      }
    }
  });

  it('[#47902] SECURITY: on the object tools too, a hidden record\'s id, its name and a made-up value get the same note', async () => {
    for (const [door, call] of await doorsOf(member)) {
      for (const [field, hiddenId, hiddenName] of [['unit', id.hidden, 'Night shift'], ['vault', id.vault, 'North vault']]) {
        const dataset = await ask(member, { [field]: 'made_up_value' });
        for (const value of [hiddenId, hiddenName, 'made_up_value']) {
          for (const { tool, note, sentence } of await askObjectTools(call, { [field]: value })) {
            expect(JSON.parse(JSON.stringify({ note, sentence }).replaceAll(value, 'made_up_value')), `${door} ${tool} ${field}`)
              .toEqual({ note: dataset.note, sentence: dataset.sentence });
          }
        }
      }
      for (const [where, note] of [
        [{ unit: SALES }, [{ field: 'unit', values: [{ value: SALES, storedValue: id.sales }], reference: 'rfn_department' }]],
        // The name of a client is withheld from the member, so it offers no id.
        [{ client: 'Acme' }, [{ field: 'client', values: [{ value: 'Acme' }], reference: 'rfn_client' }]],
        [{ client: id.client }, undefined],
      ] as const) {
        for (const answer of await askObjectTools(call, where)) expect(answer.note, `${door} ${answer.tool}`).toEqual(note);
      }
    }
  });

  it('[#47902] a delete_records preview gives that note on both doors, the same for a hidden and a made-up name, and deletes nothing', async () => {
    const kept = async () => ((await ql.find('rfn_expense', SYS)) as any[]).map((row) => String(row.id)).sort();
    const before = await kept();
    expect(before).toEqual([id.paid, id.other].sort());
    const previewOf = async (call: Call, value: string) => {
      const preview = await call('delete_records', { objectName: 'rfn_expense', where: { unit: { $ne: value } } });
      return { matched: preview.matched, note: preview.notAnOption, sentence: preview.ifNotAnOption };
    };
    const sales = await ask(admin, { unit: SALES });
    for (const [door, call] of await doorsOf(admin)) {
      // Negated, a name selects every row, and the preview says so; the id offered selects the one meant.
      expect(await previewOf(call, SALES), door).toEqual({ matched: 2, note: sales.note, sentence: sales.sentence });
      expect(await previewOf(call, id.sales), door).toEqual({ matched: 1, note: undefined, sentence: undefined });
    }
    const madeUp = await ask(member, { unit: 'made_up_value' });
    for (const [door, call] of await doorsOf(member)) {
      for (const value of ['Night shift', 'made_up_value']) {
        expect(JSON.parse(JSON.stringify(await previewOf(call, value)).replaceAll(value, 'made_up_value')), `${door} ${value}`)
          .toEqual({ matched: 2, note: madeUp.note, sentence: madeUp.sentence });
      }
    }
    expect(await kept()).toEqual(before);
  });

  it('[#48317] {current_user_id} is judged as the login id written out, on every tool and both doors, and shown as sent', async () => {
    const TOKEN = '{current_user_id}';
    const memberId = String((await ql.findOne('sys_user', { where: { email: MEMBER }, ...SYS })).id);
    for (const [token, login] of [[admin, id.owner], [member, memberId]]) {
      for (const [door, call] of await doorsOf(token)) {
        const askAll = async (where: Record<string, unknown>) => {
          const { total, note, sentence } = await ask(token, where);
          const preview = await call('delete_records', { objectName: 'rfn_expense', where });
          return [
            { tool: 'query_dataset', total, note, sentence },
            ...await askObjectTools(call, where),
            { tool: 'delete_records', total: preview.matched, note: preview.notAnOption, sentence: preview.ifNotAnOption },
          ];
        };
        for (const filterOf of [(value: string) => ({ employee: value }), (value: string) => ({ employee: { $ne: value } }), (value: string) => ({ vault: value })]) {
          const where = JSON.stringify(filterOf(TOKEN));
          const placeholder = await askAll(filterOf(TOKEN));
          for (const { tool, note, sentence } of placeholder) {
            // The member may not read vaults at all, so that object is not named.
            const reference = where.includes('vault') ? (token === admin ? { reference: 'rfn_vault' } : {}) : { reference: 'rfn_employee' };
            expect(note, `${door} ${tool} ${where}`).toEqual([{ field: Object.keys(filterOf(TOKEN))[0], values: [{ value: TOKEN }], ...reference }]);
            expect(sentence, `${door} ${tool} ${where}`).toContain('you can read no record with the value sent as its id');
          }
          expect(JSON.stringify(placeholder), `${door} ${where}`).toBe(JSON.stringify(await askAll(filterOf(login))).replaceAll(login, TOKEN));
        }
        // A field that does hold the login, and the employee found through the login: the member has no grant on sys_user.
        for (const value of [TOKEN, login]) {
          for (const where of [{ owner_id: value }, { owner_id: { $ne: value } }, { employee: { user: value } }]) {
            for (const { tool, note } of await askAll(where)) expect(note, `${door} ${tool} ${JSON.stringify(where)}`).toBeUndefined();
          }
        }
      }
    }
    // Both spellings of the placeholder in one filter: none is doubted on a field that holds the login, each is noted on the other.
    for (const [where, note] of [
      [{ $or: [{ owner_id: TOKEN }, { owner_id: `$${TOKEN}` }] }, undefined],
      [{ employee: { $in: [TOKEN, `$${TOKEN}`] } }, [{ field: 'employee', values: [{ value: TOKEN }, { value: `$${TOKEN}` }], reference: 'rfn_employee' }]],
    ] as const) {
      expect((await ask(admin, where)).note, JSON.stringify(where)).toEqual(note);
      for (const answer of await askObjectTools(overHttp(admin), where)) expect(answer.note, `${answer.tool} ${JSON.stringify(where)}`).toEqual(note);
    }
    expect((await ask(admin, { claimant: TOKEN })).note).toEqual([{ field: 'claimant', values: [{ value: TOKEN }], reference: 'rfn_employee' }]);
    expect((await ask(admin, { employee: { user: TOKEN } })).total).toBe(10);
  });
});
