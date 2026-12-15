// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A member's agent answers "Which of my tasks are overdue?" from `sys_task`,
// and reads the member's notes from `sys_note`, with the existing MCP record
// tools.
//
// Both objects declare `enable.aiReadable: true`, which admits them to the MCP
// read tools past the `sys_*` refusal. Nothing else changes: what the agent is
// served is decided by the gates the member's own list already runs —
//
//   - `sys_task`: private sharing over `owner_id` (the creator), plus the
//     `sys_task_assignee` sharing rule (the assignee);
//   - `sys_note`: private sharing over `owner_id` (the creator).
//
// Nothing in this file grants either object: every member holds the shipped
// baseline (`member_default` opens both objects) and an app set naming the
// app's own object.
//
// Real `SecurityPlugin`, real sharing service, real MCP plugin, live `/mcp`
// transport.
//
//   ⭐ "Which of my tasks are overdue?": member A is served A's overdue tasks,
//      the one B assigned to A included, and never B's private task — by
//      query, by id and by count;
//   ⭐ notes: A reads A's note and never B's — by query, by id and by count;
//   ⭐ list_objects and describe_object name both objects;
//   ⭐ no write tool opens either object;
//   ⭐ the primary-record pointer: a task and a note of A's that name a record
//      A cannot read serve the raw `object_name` + `record_id` pair and never
//      that record's name, through every read tool (query, expand, get,
//      aggregate, a group key, the record itself) — with the stored value and
//      an admin's read as the controls proving the name exists;
//   ⭐ the agent reads exactly the rows the member's own HTTP data door serves.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { assertArmed, armedWhen } from './armed.js';

const TASK = 'sys_task';
const NOTE = 'sys_note';
/** The app's own object, private: the record a pointer names that A cannot read. */
const ACCOUNT = 'tnmcp_account';
const SYS = { context: { isSystem: true } } as const;
/** The tool layer's system-object refusal of `object`, in the ADR-0112 envelope. */
const SYSTEM_OBJECT_REFUSAL = (object: string) => ({
  code: 'PERMISSION_DENIED',
  status: 403,
  message: expect.stringContaining(`"${object}"`),
});
type Row = Record<string, any>;
const rowsOf = (r: any): Row[] =>
  (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : Array.isArray(r?.value) ? r.value : Array.isArray(r?.data) ? r.data : []);
const recordOf = (body: any) => body?.data?.record ?? body?.record ?? body?.data ?? body;

const DOMAIN = 'tnmcp.verify.test';
const MEMBER_A = `ana@${DOMAIN}`;
const MEMBER_B = `ben@${DOMAIN}`;
/** The name of B's private account: it must never reach A through a pointer. */
const SECRET_NAME = 'TNMCP-SECRET-ACCOUNT-NAME';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const YESTERDAY = new Date(NOW - DAY).toISOString();
const LAST_WEEK = new Date(NOW - 7 * DAY).toISOString();
const TOMORROW = new Date(NOW + DAY).toISOString();

const account = ObjectSchema.create({
  name: ACCOUNT,
  label: 'Account',
  pluralLabel: 'Accounts',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
  },
});

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.task-note-read-over-mcp',
    namespace: 'tnmcp',
    version: '0.0.0',
    type: 'app',
    name: 'Task And Note Read Over MCP Fixture',
    description: 'One private object a task and a note can point at, read by an agent over MCP.',
  },
  objects: [account],
});

/** The app's own object only: nothing here names `sys_task` or `sys_note`. */
const appSet: PermissionSet = PermissionSetSchema.parse({
  name: 'tnmcp_app',
  label: 'Task And Note Read Over MCP — the app object',
  objects: { [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});

type Caller = { bearer: string };

describe('a member\'s agent reads tasks and notes over MCP under the member\'s own access', () => {
  let stack: VerifyStack;
  let ql: any;
  const bearer: Record<string, string> = {};
  const uid: Record<string, string> = {};
  /** Task and note ids by role in the fixture. */
  const id: Record<string, string> = {};

  const idOf = async (email: string): Promise<string> =>
    String((await ql.findOne('sys_user', { where: { email }, context: SYS.context }))?.id ?? '');

  /** One MCP JSON-RPC call over the live transport, as a bearer. */
  const rpc = async (as: Caller, method: string, params: Record<string, unknown>) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${as.bearer}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.error, JSON.stringify(body.error)).toBeUndefined();
    return body.result;
  };
  /** One `tools/call`, its first content block parsed. */
  const tool = async (as: Caller, name: string, args: Record<string, unknown>) => {
    const result = await rpc(as, 'tools/call', { name, arguments: args });
    const text = String(result?.content?.[0]?.text ?? '');
    let payload: any;
    try { payload = JSON.parse(text); } catch { payload = { message: text }; }
    return { isError: result?.isError === true, payload, text };
  };
  const a = (): Caller => ({ bearer: bearer.a });
  const query = async (as: Caller, objectName: string, args: Record<string, unknown>) => {
    const answer = await tool(as, 'query_records', { objectName, ...args });
    expect(answer.isError, answer.text).toBe(false);
    return { rows: rowsOf(answer.payload), text: answer.text };
  };
  const idsOf = (rows: Row[]) => rows.map((r) => String(r.id)).sort();

  /** A row a member creates through the HTTP data door, as the console does. */
  const createAs = async (token: string, object: string, fields: Record<string, unknown>): Promise<string> => {
    const res = await stack.apiAs(token, 'POST', `/data/${object}`, fields);
    expect(res.status, await res.clone().text()).toBe(201);
    const created = recordOf(await res.json())?.id;
    expect(created, `the ${object} row carries an id`).toBeTruthy();
    return String(created);
  };
  const storedRow = async (object: string, rowId: string): Promise<Row | undefined> =>
    rowsOf(await ql.find(object, { where: { id: rowId }, context: SYS.context }))[0];

  /** The agent's question, as an agent issues it: open, due before now, and mine. */
  const overdueMine = () => ({
    status: { $ne: 'done' },
    due_at: { $lt: new Date().toISOString() },
    $or: [{ owner_id: uid.a }, { assignee_id: uid.a }],
  });

  beforeAll(async () => {
    stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, appSet],
        fallbackPermissionSet: appSet.name,
      }),
      extraPlugins: [new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    bearer.admin = await stack.signIn(); // the seeded platform admin
    bearer.a = await stack.signUp(MEMBER_A, 'Tnmcp!Pass123', 'Ana Tnmcp');
    bearer.b = await stack.signUp(MEMBER_B, 'Tnmcp!Pass123', 'Ben Tnmcp');
    uid.a = await idOf(MEMBER_A);
    uid.b = await idOf(MEMBER_B);

    // B's private account: the record a pointer names that A cannot read.
    id.account = await createAs(bearer.b, ACCOUNT, { name: SECRET_NAME });

    // A's own tasks, written at the data door as A.
    id.aOverdue = await createAs(bearer.a, TASK, { title: 'Ana overdue own', status: 'todo', due_at: YESTERDAY, assignee_id: uid.a });
    id.aInProgressOverdue = await createAs(bearer.a, TASK, { title: 'Ana overdue in progress', status: 'in_progress', due_at: LAST_WEEK, assignee_id: uid.a });
    id.aFuture = await createAs(bearer.a, TASK, { title: 'Ana due tomorrow', status: 'todo', due_at: TOMORROW, assignee_id: uid.a });
    id.aDone = await createAs(bearer.a, TASK, { title: 'Ana done late', status: 'done', due_at: LAST_WEEK, assignee_id: uid.a });
    // B's tasks: one B assigned to A (A reads it through the assignee rule),
    // and one private to B (A never reads it).
    id.bAssignedToA = await createAs(bearer.b, TASK, { title: 'Ben asks Ana, overdue', status: 'todo', due_at: YESTERDAY, assignee_id: uid.a });
    id.bPrivate = await createAs(bearer.b, TASK, { title: 'Ben private overdue', status: 'todo', due_at: YESTERDAY, assignee_id: uid.b });

    // Notes: one each, private to its creator.
    id.aNote = await createAs(bearer.a, NOTE, { title: 'Ana note', body: 'Ana writes this.' });
    id.bNote = await createAs(bearer.b, NOTE, { title: 'Ben note', body: 'Ben writes this.' });

    // The trap: a task and a note OWNED BY A whose primary record is B's
    // private account. A's own write is refused that pointer (the hook asks
    // A's read), so the platform writes it, as a seed or an import would.
    const trapTask = await ql.insert(TASK, {
      title: 'Ana task about an unreadable record', status: 'todo', assignee_id: uid.a, owner_id: uid.a,
      object_name: ACCOUNT, record_id: id.account,
    }, SYS);
    id.trapTask = String(trapTask.id);
    const trapNote = await ql.insert(NOTE, {
      title: 'Ana note about an unreadable record', body: 'A pointer only.', owner_id: uid.a,
      object_name: ACCOUNT, record_id: id.account,
    }, SYS);
    id.trapNote = String(trapNote.id);

    await assertArmed([
      armedWhen({
        control: 'the pointed account holds the secret name at rest and is B\'s',
        disarmedBy: 'an account with no name, or one A owns, would let every "name not served" pin pass over nothing',
        observe: async () => {
          const row = await storedRow(ACCOUNT, id.account);
          return { name: row?.name, owner: String(row?.owner_id ?? row?.owner ?? '') };
        },
        armed: (o) => o.name === SECRET_NAME && o.owner === uid.b,
        describe: (o) => `name: ${o.name}; owner is B: ${o.owner === uid.b}`,
      }),
      armedWhen({
        control: 'A cannot read the pointed account at the HTTP data door',
        disarmedBy: 'an account A can read would make the pointer trap a pin on an ordinary readable record',
        observe: async () => {
          const res = await stack.apiAs(bearer.a, 'GET', `/data/${ACCOUNT}/${id.account}`);
          return { status: res.status, text: await res.text() };
        },
        armed: (o) => o.status === 404 && !o.text.includes(SECRET_NAME),
        describe: (o) => `status ${o.status}`,
      }),
      armedWhen({
        control: 'the trap rows are A\'s and carry the pointer at rest',
        disarmedBy: 'a trap row with no pointer, or not owned by A, would let the pointer pins pass vacuously',
        observe: async () => {
          const t = await storedRow(TASK, id.trapTask);
          const n = await storedRow(NOTE, id.trapNote);
          return [t, n].map((r) => ({ owner: String(r?.owner_id ?? ''), object: r?.object_name, record: String(r?.record_id ?? '') }));
        },
        armed: (o) => o.every((r) => r.owner === uid.a && r.object === ACCOUNT && r.record === id.account),
        describe: (o) => JSON.stringify(o),
      }),
      armedWhen({
        control: 'B\'s private task and note are B\'s at rest, and the task is overdue and open',
        disarmedBy: 'a "private" row A owns, or one outside the question, would pass the invisibility pins vacuously',
        observe: async () => {
          const t = await storedRow(TASK, id.bPrivate);
          const n = await storedRow(NOTE, id.bNote);
          return { task: String(t?.owner_id ?? ''), assignee: String(t?.assignee_id ?? ''), status: t?.status, note: String(n?.owner_id ?? '') };
        },
        armed: (o) => o.task === uid.b && o.assignee === uid.b && o.status === 'todo' && o.note === uid.b,
        describe: (o) => JSON.stringify(o),
      }),
    ]);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('⭐ list_objects and describe_object name both objects for the member', async () => {
    const listed = await tool(a(), 'list_objects', {});
    expect(listed.isError, listed.text).toBe(false);
    const names = (listed.payload.objects as any[]).map((o) => o.name);
    expect(names).toEqual(expect.arrayContaining([TASK, NOTE]));

    for (const [object, field] of [[TASK, '"due_at"'], [NOTE, '"heading"']] as const) {
      const described = await tool(a(), 'describe_object', { objectName: object });
      expect(described.isError, described.text).toBe(false);
      const text = JSON.stringify(described.payload);
      expect(text).toContain(field);
      expect(text).toContain('"record_id"');
    }
  });

  it('⭐ "Which of my tasks are overdue?": A\'s open overdue tasks, the one B assigned to A included, never B\'s private task', async () => {
    const { rows, text } = await query(a(), TASK, { where: overdueMine(), fields: ['id', 'title', 'status', 'due_at', 'owner_id', 'assignee_id'] });
    expect(idsOf(rows)).toEqual([id.aOverdue, id.aInProgressOverdue, id.bAssignedToA].sort());
    expect(text).not.toContain('Ben private overdue');

    // The same question with no "mine" clause: the member's own access is
    // what narrows it, so B's private overdue task is still not served.
    const unscoped = await query(a(), TASK, { where: { status: { $ne: 'done' }, due_at: { $lt: new Date().toISOString() } } });
    expect(idsOf(unscoped.rows)).toEqual([id.aOverdue, id.aInProgressOverdue, id.bAssignedToA].sort());

    // The control: B reads B's private task with the same unscoped question.
    const asB = await query({ bearer: bearer.b }, TASK, { where: { status: { $ne: 'done' }, due_at: { $lt: new Date().toISOString() } } });
    expect(idsOf(asB.rows)).toContain(id.bPrivate);
  });

  it('⭐ B\'s private task is invisible to A by id and by count; A\'s own and assigned tasks are read by id', async () => {
    const hidden = await tool(a(), 'get_record', { objectName: TASK, recordId: id.bPrivate });
    expect(hidden.isError, hidden.text).toBe(true);
    expect(hidden.payload?.error).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    expect(hidden.text).not.toContain('Ben private overdue');

    for (const visible of [id.aOverdue, id.bAssignedToA]) {
      const one = await tool(a(), 'get_record', { objectName: TASK, recordId: visible });
      expect(one.isError, one.text).toBe(false);
      expect(String((one.payload?.record ?? one.payload).id)).toBe(visible);
    }

    const counted = await tool(a(), 'aggregate_records', {
      objectName: TASK,
      where: overdueMine(),
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(counted.isError, counted.text).toBe(false);
    expect(JSON.stringify(counted.payload)).toContain('"n":3');

    const all = await tool(a(), 'aggregate_records', { objectName: TASK, aggregations: [{ function: 'count', alias: 'n' }] });
    expect(all.isError, all.text).toBe(false);
    // A's four, the one B assigned, and the trap task: six; B's private one is not counted.
    expect(JSON.stringify(all.payload)).toContain('"n":6');
  });

  it('⭐ notes: A reads A\'s notes and never B\'s, by query, by id and by count', async () => {
    const { rows, text } = await query(a(), NOTE, { limit: 50 });
    expect(idsOf(rows)).toEqual([id.aNote, id.trapNote].sort());
    expect(text).not.toContain('Ben writes this.');

    const hidden = await tool(a(), 'get_record', { objectName: NOTE, recordId: id.bNote });
    expect(hidden.isError, hidden.text).toBe(true);
    expect(hidden.payload?.error).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    expect(hidden.text).not.toContain('Ben writes this.');

    const own = await tool(a(), 'get_record', { objectName: NOTE, recordId: id.aNote });
    expect(own.isError, own.text).toBe(false);
    expect((own.payload?.record ?? own.payload).heading).toBe('Ana note');

    const counted = await tool(a(), 'aggregate_records', { objectName: NOTE, aggregations: [{ function: 'count', alias: 'n' }] });
    expect(counted.isError, counted.text).toBe(false);
    expect(JSON.stringify(counted.payload)).toContain('"n":2');

    // The control: B reads B's note.
    const asB = await query({ bearer: bearer.b }, NOTE, { limit: 50 });
    expect(idsOf(asB.rows)).toContain(id.bNote);
  });

  describe('⭐ the primary-record pointer: the raw pair, never the name of a record A cannot read', () => {
    for (const [object, key] of [[TASK, 'trapTask'], [NOTE, 'trapNote']] as const) {
      it(`${object}: query_records and get_record serve object_name + record_id raw, with no label and no field of the record`, async () => {
        const queried = await query(a(), object, { where: { id: id[key] } });
        expect(idsOf(queried.rows)).toEqual([id[key]]);
        const [row] = queried.rows;
        expect(row.object_name).toBe(ACCOUNT);
        expect(String(row.record_id)).toBe(id.account);
        expect(Object.keys(row).filter((k) => k.startsWith('record_id') && k !== 'record_id')).toEqual([]);
        expect(queried.text).not.toContain(SECRET_NAME);

        const one = await tool(a(), 'get_record', { objectName: object, recordId: id[key] });
        expect(one.isError, one.text).toBe(false);
        const record = one.payload?.record ?? one.payload;
        expect(record.object_name).toBe(ACCOUNT);
        expect(String(record.record_id)).toBe(id.account);
        expect(one.text).not.toContain(SECRET_NAME);
      });

      it(`${object}: expand on the pointer is refused before anything is read (it is no relationship field)`, async () => {
        const expanded = await tool(a(), 'query_records', { objectName: object, where: { id: id[key] }, expand: ['record_id'] });
        expect(expanded.isError, expanded.text).toBe(true);
        expect(expanded.payload?.error).toMatchObject({ code: 'INVALID_FIELD', status: 400 });
        expect(expanded.text).not.toContain(SECRET_NAME);
      });

      it(`${object}: aggregate grouped by the pointer serves the raw id and no label`, async () => {
        const grouped = await tool(a(), 'aggregate_records', {
          objectName: object,
          where: { id: id[key] },
          groupBy: ['object_name', 'record_id'],
          aggregations: [{ function: 'count', alias: 'n' }],
        });
        expect(grouped.isError, grouped.text).toBe(false);
        expect(grouped.text).toContain(id.account);
        expect(grouped.text).not.toContain(SECRET_NAME);
        expect(grouped.text).not.toContain('record_id__label');
      });
    }

    it('the pointed record itself stays unreadable to A: by id and by query', async () => {
      const byId = await tool(a(), 'get_record', { objectName: ACCOUNT, recordId: id.account });
      expect(byId.isError, byId.text).toBe(true);
      expect(byId.payload?.error).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
      expect(byId.text).not.toContain(SECRET_NAME);

      const byQuery = await query(a(), ACCOUNT, { where: { id: id.account } });
      expect(byQuery.rows).toEqual([]);
      expect(byQuery.text).not.toContain(SECRET_NAME);
    });

    it('the controls: the stored value and an admin\'s read carry the name, so its absence above is withholding', async () => {
      expect((await storedRow(ACCOUNT, id.account))?.name).toBe(SECRET_NAME);
      const admin = await tool({ bearer: bearer.admin }, 'get_record', { objectName: ACCOUNT, recordId: id.account });
      expect(admin.isError, admin.text).toBe(false);
      expect((admin.payload?.record ?? admin.payload).name).toBe(SECRET_NAME);
    });
  });

  it('⭐ no write tool opens sys_task or sys_note', async () => {
    for (const object of [TASK, NOTE]) {
      const own = object === TASK ? id.aOverdue : id.aNote;
      const field = 'title';
      const before = await storedRow(object, own);
      const writes: Array<[string, Record<string, unknown>]> = [
        ['create_record', { objectName: object, data: { title: 'Planted by agent' } }],
        ['update_record', { objectName: object, recordId: own, data: { [field]: 'Renamed by agent' } }],
        ['delete_record', { objectName: object, recordId: own, confirm: true }],
        ['delete_records', { objectName: object, recordIds: [own], confirm: true }],
      ];
      for (const [name, args] of writes) {
        const refused = await tool(a(), name, args);
        expect(refused.isError, `${name}: ${refused.text}`).toBe(true);
        // The tool layer's system-object refusal, before the bridge is called.
        expect(refused.payload?.error, name).toEqual(SYSTEM_OBJECT_REFUSAL(object));
      }
      const after = await storedRow(object, own);
      expect(after?.[field]).toBe(before?.[field]);
      expect(rowsOf(await ql.find(object, { where: { title: 'Planted by agent' }, context: SYS.context }))).toEqual([]);
    }
  });

  it('⭐ the agent reads exactly the rows the member\'s own HTTP data door serves', async () => {
    for (const object of [TASK, NOTE]) {
      const res = await stack.apiAs(bearer.a, 'GET', `/data/${object}?$top=50`);
      expect(res.status).toBe(200);
      const doorRows = rowsOf(await res.json());
      const agent = await query(a(), object, { limit: 50 });
      expect(idsOf(agent.rows), object).toEqual(idsOf(doorRows));
      expect(idsOf(agent.rows).length, object).toBeGreaterThan(0);
    }
  });
});
