// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46586 · ruling 8183297368, option A] While an approval step waits on a
// person, that person reads the one record the request is about, whatever other
// permission sets they hold. Over REST and MCP on a real boot, with the real
// approvals service.
//
// Four people stand on one step: with and without a grant on the object, each
// with and without a second set whose row rule leaves the record out. Before
// this, the two with the rule were answered 404 by every door below and could
// still approve.
//
//   - every read door serves each of them the record under review;
//   - the rule still bounds every other record, and the step opens no write;
//   - an administrator who may decide any request reads what waits, beside a
//     rule of their own, until each request ends;
//   - the read ends with the step, and with the membership.
//
// The composition itself, the organization wall, hidden fields and `explain`'s
// wording are plugin-security's `pending-approver-read-row-rule-46586`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { MCPServerPlugin } from '@objectstack/mcp';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const OPEN = 'aprr_open';
const PRIVATE = 'aprr_private';
const LINE = 'aprr_line';
const mail = (who: string) => `aprr-${who}@verify.test`;

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } as const;
const WORK = { sys_approval_request: READ, sys_attachment: READ, sys_file: READ, sys_comment: { ...READ, allowCreate: true }, sys_activity: READ };
const ALL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowExport: true };
const [NONE, HOLDER, RULE] = ['aprr_none', 'aprr_holder', 'aprr_rule'] as const;
const sets = [
  { name: NONE, label: 'No grant on the objects', objects: WORK },
  { name: HOLDER, label: 'Every right on the objects', objects: { ...WORK, [OPEN]: ALL, [PRIVATE]: ALL, [LINE]: ALL } },
  {
    name: RULE, label: 'A row rule and no grant', objects: {},
    rowLevelSecurity: [OPEN, PRIVATE].map((object) => ({ name: `east_${object}`, object, operation: 'select', using: "region == 'east'" })),
  },
].map((set) => PermissionSetSchema.parse(set));

/** Who stands on the step, and what they hold. */
const APPROVERS: Record<string, string[]> = {
  holder: [HOLDER], none: [NONE], 'holder-rule': [HOLDER, RULE], 'none-rule': [NONE, RULE],
};
const RULED = ['holder-rule', 'none-rule'] as const;

const business = (name: string, sharingModel: 'public_read' | 'private') => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel, enable: { files: true },
  fields: { name: Field.text({ label: 'Name', required: true, searchable: true }), region: Field.text({ label: 'Region' }), kind: Field.text({ label: 'Kind' }) },
});
const line = ObjectSchema.create({
  name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'controlled_by_parent',
  fields: { name: Field.text({ label: 'Name' }), record: Field.masterDetail(OPEN, { label: 'Record' }) },
});
const review = (object: string) => defineFlow({
  name: `${object}_review`, label: 'Review', description: 'Opens one step that waits on everybody named.', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: object, triggerType: 'record-after-create', condition: 'kind == "review"' } },
    {
      id: 'review', type: 'approval', label: 'Review',
      config: { approvers: Object.keys(APPROVERS).map((who) => ({ type: 'user', value: mail(who) })), behavior: 'unanimous', lockRecord: false },
    },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
  ],
});

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.approval-pending-approver-row-rule', namespace: 'aprr', version: '0.0.0', type: 'app',
    name: 'Pending Approver Beside a Row Rule Fixture', description: 'One approval step on an open and on a private object.',
  },
  requires: ['automation', 'triggers'],
  objects: [business(OPEN, 'public_read'), business(PRIVATE, 'private'), line],
  flows: [review(OPEN), review(PRIVATE)],
});

interface Answer { status: number; text: string; json: any }

describe('[#46586] an approver reads the record under review beside a row rule of another set', () => {
  let stack: VerifyStack;
  let ql: any;
  const token: Record<string, string> = {};
  const ids: Record<string, Record<string, string>> = {};

  const call = async (who: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token[who]!, method, path, body);
    const text = await res.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* a file */ }
    return { status: res.status, text, json };
  };
  const nameOf = (object: string, key: string) => `needle ${object} ${key}`;
  const make = async (object: string, body: Record<string, unknown>) => {
    const made = await call('submitter', 'POST', `/data/${object}`, body);
    expect(made.status, made.text).toBe(201);
    return String(made.json.id ?? made.json.record?.id);
  };
  /** One record of `object` with a comment, a file and a line, a step waiting on it where its kind is `review`. */
  const open = async (object: string, key: string, kind: string) => {
    const id = await make(object, { name: nameOf(object, key), region: 'west', kind });
    ids[object] = { ...ids[object], [key]: id };
    const said = await call('submitter', 'POST', '/data/sys_comment', { thread_id: `${object}:${id}`, body: nameOf(object, key) });
    expect(said.status, said.text).toBe(201);
    await ql.insert('sys_attachment', { parent_object: object, parent_id: id, file_id: `file_${id}`, file_name: `${nameOf(object, key)}.txt`, mime_type: 'text/plain', size: 1 }, SYS);
    if (object === OPEN) await make(LINE, { name: nameOf(LINE, key), record: id });
    return id;
  };
  const requestOn = async (object: string, key: string) =>
    (await ql.find('sys_approval_request', { where: { object_name: object, record_id: ids[object]![key], status: 'pending' }, ...SYS }))[0]?.id as string | undefined;
  const reject = async (who: string, object: string, key: string) => {
    const done = await call(who, 'POST', `/approvals/requests/${await requestOn(object, key)}/reject`, { comment: 'No.' });
    expect(done.status, done.text).toBe(200);
  };
  const mcp = async (who: string, name: string, args: unknown): Promise<Answer> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token[who]}`, Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return { status: res.status, text: await res.text(), json: {} };
  };

  /** The doors that serve many rows, each asked for everything it has of `object`. */
  const LISTS: Record<string, (who: string, object: string) => Promise<Answer>> = {
    list: (who, o) => call(who, 'GET', `/data/${o}?limit=50`),
    query: (who, o) => call(who, 'POST', `/data/${o}/query`, {}),
    search: (who, o) => call(who, 'GET', `/search?q=needle&objects=${o}`),
    comments: (who) => call(who, 'GET', '/data/sys_comment?limit=200'),
    attachments: (who, o) => call(who, 'GET', `/data/sys_attachment?limit=200&parent_object=${o}`),
    activity: (who, o) => call(who, 'GET', `/data/sys_activity?limit=200&object_name=${o}`),
    dataset: (who, o) => call(who, 'POST', '/analytics/dataset/query', {
      dataset: { name: `${o}_draft`, label: 'Draft', object: o, dimensions: [{ name: 'name', field: 'name' }], measures: [{ name: 'cnt', aggregate: 'count' }] },
      selection: { dimensions: ['name'], measures: ['cnt'] },
    }),
    MCP: (who, o) => mcp(who, 'query_records', { objectName: o }),
  };
  /** The keys of the records an answer shows, or its status where it refuses. */
  const shown = (object: string, answer: Answer): string[] | number =>
    answer.status >= 300 ? answer.status : Object.keys(ids[OPEN]!).filter((key) => answer.text.includes(nameOf(object, key)));
  const page = (who: string, object: string, key: string) => call(who, 'POST', `/data/${object}/${ids[object]![key]}/page`, { readBasis: true });

  beforeAll(async () => {
    stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...sets], fallbackPermissionSet: NONE }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), new AuditPlugin(), new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const people: Record<string, string[]> = { submitter: [HOLDER], ...APPROVERS, stranger: [HOLDER, RULE], admin: ['organization_admin', RULE] };
    for (const [who, held] of Object.entries(people)) {
      token[who] = await stack.signUp(mail(who));
      const { id } = await ql.findOne('sys_user', { where: { email: mail(who) }, ...SYS });
      for (const set of held) await ql.insert('sys_user_permission_set', { user_id: id, permission_set: set }, SYS);
    }
    for (const object of [OPEN, PRIVATE]) {
      await open(object, 'review', 'review');
      await open(object, 'plain', 'plain');
    }
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('every read door serves the record under review to each approver, with the second set and without it', async () => {
    for (const object of [OPEN, PRIVATE]) {
      expect((await call('stranger', 'GET', `/data/${object}/${ids[object]!.review}`)).status, 'the rule leaves the record out').toBe(404);
      for (const who of Object.keys(APPROVERS)) {
        const at = `${who} on ${object}`;
        expect((await call(who, 'GET', `/data/${object}/${ids[object]!.review}`)).status, `${at}: by id`).toBe(200);
        const opened = await page(who, object, 'review');
        expect([opened.status, opened.json.data?.readBasis], `${at}: the record page`).toEqual([200, who === 'holder' && object === OPEN ? 'own' : 'approval_step']);
        const rows = who === 'holder' && object === OPEN ? ['review', 'plain'] : ['review'];
        for (const [door, ask] of Object.entries(LISTS)) expect(shown(object, await ask(who, object)), `${at}: ${door}`).toEqual(rows);
        expect((await call(who, 'GET', `/data/${object}?$top=1&$count=true`)).json.total, `${at}: list total`).toBe(rows.length);
        const counted = await call(who, 'POST', `/data/${object}/query`, { aggregations: [{ function: 'count', alias: 'n' }] });
        expect(Number(counted.json.records?.[0]?.n), `${at}: count`).toBe(rows.length);
        // The step gives no export; the object's own export right is asked as ever.
        expect(shown(object, await call(who, 'GET', `/data/${object}/export?format=csv`)), `${at}: export`).toEqual(who.startsWith('holder') ? rows : 403);
        if (object === OPEN) expect(shown(LINE, await call(who, 'GET', `/data/${LINE}?limit=50`)), `${at}: its lines`).toEqual(rows);
        const explained = await call(who, 'POST', '/security/explain', { object, operation: 'read', recordId: ids[object]!.review });
        expect((explained.json.data ?? explained.json).record, `${at}: explain`).toMatchObject({ visible: true });
      }
    }
  }, 120_000);

  it('the rule still bounds every other record, and the step opens no write', async () => {
    for (const object of [OPEN, PRIVATE]) {
      for (const who of RULED) {
        const at = `${who} on ${object}`;
        const { review: rec, plain } = ids[object]!;
        expect((await call(who, 'GET', `/data/${object}/${plain}`)).status, `${at}: another record`).toBe(404);
        expect((await call(who, 'PATCH', `/data/${object}/${rec}`, { name: 'x' })).status, `${at}: edit`).toBe(403);
        expect((await call(who, 'DELETE', `/data/${object}/${rec}`)).status, `${at}: delete`).toBe(403);
        expect((await call(who, 'POST', '/data/sys_comment', { thread_id: `${object}:${rec}`, body: 'c' })).status, `${at}: comment`).toBe(403);
        expect((await call(who, 'POST', '/share-links', { object, recordId: rec })).status, `${at}: share link`).toBeGreaterThanOrEqual(400);
        if (object === OPEN) expect((await call(who, 'POST', `/data/${LINE}`, { name: 'x', record: rec })).status, `${at}: a new line`).toBeGreaterThanOrEqual(400);
      }
      expect((await ql.findOne(object, { where: { id: ids[object]!.review }, ...SYS }))?.name).toBe(nameOf(object, 'review'));
    }
    expect(await ql.count(LINE, SYS), 'no line was added').toBe(2);
  }, 60_000);

  it('an administrator who may decide any request reads what waits, beside a rule of their own, until each request ends', async () => {
    await open(OPEN, 'second', 'review');
    const read = async () => shown(OPEN, await LISTS.list!('admin', OPEN));
    expect(await read()).toEqual(['review', 'second']);
    expect((await call('admin', 'GET', `/data/${OPEN}/${ids[OPEN]!.plain}`)).status, 'nothing waits on it').toBe(404);
    await reject('admin', OPEN, 'second');
    expect(await read()).toEqual(['review']);
    expect((await call('admin', 'GET', `/data/${OPEN}/${ids[OPEN]!.second}`)).status).toBe(404);
  }, 60_000);

  it('a person who is no longer a member reads nothing by the step', async () => {
    const who = 'none-rule';
    const { id } = await ql.findOne('sys_user', { where: { email: mail(who) }, ...SYS });
    for (const row of await ql.find('sys_member', { where: { user_id: id }, ...SYS })) await ql.delete('sys_member', { where: { id: row.id }, ...SYS });
    for (const object of [OPEN, PRIVATE]) {
      expect((await call(who, 'GET', `/data/${object}/${ids[object]!.review}`)).status, object).toBeGreaterThanOrEqual(400);
    }
  }, 60_000);

  it('they decide it, and the read ends with the step', async () => {
    for (const object of [OPEN, PRIVATE]) {
      await reject('holder-rule', object, 'review');
      expect(await requestOn(object, 'review')).toBeUndefined();
      expect((await call('holder-rule', 'GET', `/data/${object}/${ids[object]!.review}`)).status).toBe(404);
      for (const [door, ask] of Object.entries(LISTS)) expect(shown(object, await ask('holder-rule', object)), `${object}: ${door}`).toEqual([]);
      expect(shown(object, await call('holder-rule', 'GET', `/data/${object}/export?format=csv`)), `${object}: export`).toEqual([]);
    }
    expect(shown(LINE, await call('holder-rule', 'GET', `/data/${LINE}?limit=50`)), 'its lines').toEqual([]);
  }, 60_000);
});
