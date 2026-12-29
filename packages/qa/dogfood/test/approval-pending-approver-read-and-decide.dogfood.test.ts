// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ruling 6429330267] While an approval step waits on a person they may READ
// the one record the request is about, and decide the request. This file asks
// every other door that takes a record its caller can read, over REST and MCP
// on a real boot with the real approvals service.
//
// ## What is asserted
//
//   - what the step opens: the record, its comments and its files are read;
//   - each door of `DOORS` answers a person only a step lets read the record as
//     it answers them with no step waiting, and nothing runs or lands. A few
//     say "refused" where they said "not found", since the record is read;
//   - each lands for the record's owner and for a person it is shared with, a
//     step waiting on them;
//   - the approval's own verbs take a comment and a file as before, a row that
//     already names the record is edited as before, and what runs because of an
//     allowed write reads as before;
//   - the record page's `readBasis` says for each reader which of the two they
//     are (#46763), so a page can leave out what these doors refuse.
//
// Edits of the record, of its details and of its shares, and share links, are
// `approval-pending-approver-writes`'s and plugin-security's.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { MCPServerPlugin } from '@objectstack/mcp';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const mail = (who: string) => `apr-${who}@verify.test`;
const CASE = 'apr_case';
const NODE = 'apr_node';
const NOTE = 'apr_note';
const LINE = 'apr_line';
const LOG = 'apr_log';

const review = (object: string) => defineFlow({
  name: `${object}_review`, label: 'Approval', description: 'Opens one approval step.', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: object, triggerType: 'record-after-create', condition: 'kind == "review"' } },
    { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: mail('approver') }], behavior: 'first_response', lockRecord: false } },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
    { id: 'rework', type: 'approval_revise', label: 'Awaiting revision' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
    { id: 'e4', source: 'review', target: 'rework', label: 'revise' },
    { id: 'e5', source: 'rework', target: 'review', label: 'resubmit', type: 'back' },
  ],
});
const LAND = (name: string) => ({ id: 'land', type: 'create_record', label: 'Land', config: { objectName: LOG, fields: { name } } });
/** Takes a case and lands one log row, elevated. */
const takes = {
  name: 'apr_takes', label: 'Takes', description: 'Takes a case.', type: 'screen', status: 'active', runAs: 'system',
  variables: [{ name: 'case_id', type: 'text', isInput: true, objectName: CASE }],
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, LAND('flow'), { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'land' }, { id: 'e2', source: 'land', target: 'end' }],
};
/** Asks for a case, then lands one log row, elevated. */
const asks = {
  name: 'apr_asks', label: 'Asks', description: 'Asks for a case.', type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Which', fields: [{ name: 'picked', label: 'Case', type: 'lookup', reference: CASE }] } },
    LAND('answer'), { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'land' }, { id: 'e3', source: 'land', target: 'end' }],
};
const script = (name: string, source: string, more: Row = {}) => ({
  name, label: name, type: 'script', locations: ['record_page'],
  ai: { exposed: true, description: `Runs ${name}, a fixture action that lands one row.` },
  body: { language: 'js', capabilities: ['api.write', 'activity.append'], source }, ...more,
});
const land = (name: string) => `await ctx.api.object('${LOG}').insert({ name: '${name}' }); return { ok: true };`;
const text = (label: string) => Field.text({ label });

const app = defineStack({
  manifest: { id: 'com.dogfood.approval-pending-approver-read-and-decide', namespace: 'apr', version: '0.0.0', type: 'app', name: 'Read And Decide Fixture', description: 'A step on records with actions, comments, files and rows that name them.' },
  requires: ['automation', 'triggers'],
  objects: [
    ObjectSchema.create({
      name: CASE, label: 'Case', pluralLabel: 'Cases', sharingModel: 'private', enable: { files: true, feeds: true },
      fields: { name: text('Name'), kind: text('Kind') },
      actions: [
        script('apr_stamp', land('action')),
        script('apr_bulk', land('selection'), { locations: ['selection'] }),
        { name: 'apr_run', label: 'Run', type: 'flow', target: 'apr_takes', locations: ['record_page'], recordIdParam: 'case_id' },
      ],
    } as never),
    ObjectSchema.create({
      name: NODE, label: 'Node', pluralLabel: 'Nodes', sharingModel: 'private',
      fields: { name: text('Name'), kind: text('Kind'), above: { type: 'tree', label: 'Above', reference: NODE } },
    } as never),
    ObjectSchema.create({
      name: NOTE, label: 'Note', pluralLabel: 'Notes', sharingModel: 'private', enable: { files: true },
      fields: {
        name: text('Name'), about: Field.lookup(CASE, { label: 'About' }), scan: Field.file({ label: 'Scan' }),
        look_at: text('Look at'), saw: text('Saw'),
      },
      actions: [
        script('apr_param', land('param'), { params: [{ name: 'about', label: 'About', type: 'lookup', reference: CASE }] }),
        script('apr_say', `await ctx.activity.append({ object: '${CASE}', recordId: ctx.input.target, type: 'completed', summary: 'said' }); return { ok: true };`, { params: [{ name: 'target', label: 'Target', type: 'text' }] }),
      ],
    } as never),
    ObjectSchema.create({
      name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'controlled_by_parent', enable: { feeds: true },
      fields: { name: text('Name'), record: Field.masterDetail(CASE, { label: 'Record', required: true }), above: { type: 'tree', label: 'Above', reference: LINE } },
    } as never),
    ObjectSchema.create({ name: LOG, label: 'Log', pluralLabel: 'Logs', sharingModel: 'private', fields: { name: text('Name') } } as never),
  ],
  hooks: [{
    name: 'apr_note_looks', object: NOTE, events: ['beforeInsert'], runAs: 'user',
    body: {
      language: 'js', capabilities: ['api.read'],
      source: `if (ctx.input.look_at) { const row = await ctx.api.object('${CASE}').findOne({ where: { id: ctx.input.look_at } }); ctx.input.saw = row ? row.name : 'nothing'; }`,
    },
  }],
  flows: [review(CASE), review(NODE), takes, asks],
  apis: [{ name: 'apr_takes_api', path: '/api/v1/apps/apr/takes', method: 'POST', summary: 'Takes', description: 'Starts it.', type: 'flow', target: 'apr_takes', authRequired: true }],
} as never);
const EVERY = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const member = PermissionSetSchema.parse({
  name: 'apr_member', label: 'Member',
  objects: {
    ...Object.fromEntries([CASE, LINE, NODE, NOTE, 'sys_comment', 'sys_attachment', 'sys_file'].map((name) => [name, EVERY])),
    sys_approval_request: { allowRead: true }, sys_automation_run: { allowRead: true },
  },
});

/** One person, one record, and what of theirs is on it. */
interface Scene { rec: string; node: string; line: string; comment: string; reaction: string; file: string; attached: string; note: string; loose: string; ownComment: string; removed: string; renamed: string; ownFile: string }
interface Answer { status: number; code: string; json: any; raw: string }

describe('a step waiting on a person opens the read of the record and the decision, and no other door that takes a record they can read', () => {
  let stack: VerifyStack;
  let ql: any;
  let rootDir: string;
  let organization_id = '';
  /** The approver's own record, with no step on it. */
  let ownCase = '';
  const people: Record<string, { token: string; id: string }> = {};
  /** `review`: only the step lets the approver read it. `plain`: nothing does. `shared` and `own`: a step waits, and they read it anyway. */
  const scenes = {} as Record<'review' | 'plain' | 'shared' | 'own', Scene>;

  const answerOf = (status: number, raw: string): Answer => {
    let json: any;
    try { json = JSON.parse(raw); } catch { json = {}; }
    return { status, code: json?.error?.code ?? json?.code ?? '', json, raw };
  };
  const call = async (who: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(people[who]!.token, method, path, body as Row);
    return answerOf(res.status, await res.text());
  };
  const approver = (method: string, path: string, body?: unknown) => call('approver', method, path, body);
  const idOf = (r: Answer) => {
    expect(r.status, r.raw).toBeLessThan(300);
    return String(r.json.id ?? r.json.record?.id ?? r.json.data?.id);
  };
  const seed = async (object: string, row: Row) => String((await ql.insert(object, { organization_id, ...row }, SYS)).id);
  const json = (who: string) => ({ Authorization: `Bearer ${people[who]!.token}`, 'Content-Type': 'application/json' });

  /** The presigned upload, committed and not yet on any record. */
  const upload = async (who: string) => {
    const post = (path: string, body: Row) => stack.api(path, { method: 'POST', headers: json(who), body: JSON.stringify(body) });
    const { data } = (await (await post('/storage/upload/presigned', { filename: 'a.txt', mimeType: 'text/plain', size: 5, scope: 'attachments' })).json()) as any;
    const put = await stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), { method: 'PUT', headers: data.headers ?? { 'content-type': 'text/plain' }, body: 'hello' });
    expect(put.status).toBeLessThan(300);
    expect((await post('/storage/upload/complete', { fileId: data.fileId })).status).toBe(200);
    return String(data.fileId);
  };

  const open = async (kind: 'review' | 'plain', owner: 'submitter' | 'approver', shared = false): Promise<Scene> => {
    const [me, other] = [people.approver!.id, people.submitter!.id];
    const rec = idOf(await call(owner, 'POST', `/data/${CASE}`, { name: kind, kind }));
    const node = idOf(await call(owner, 'POST', `/data/${NODE}`, { name: kind, kind }));
    for (const [object_name, record_id] of shared ? [[CASE, rec], [NODE, node]] : []) {
      await seed('sys_record_share', { object_name, record_id, recipient_type: 'user', recipient_id: me, access_level: 'read', source: 'manual' });
    }
    const line = await seed(LINE, { name: 'line', record: rec, owner_id: other });
    const comment = (author_id: string, body: string) => seed('sys_comment', { thread_id: `${CASE}:${rec}`, body, author_id, author_name: 'n', created_by: author_id });
    const attach = (file_id: string, uploaded_by: string) =>
      seed('sys_attachment', { parent_object: CASE, parent_id: rec, file_id, file_name: 'a.txt', uploaded_by, created_by: uploaded_by });
    const theirs = await comment(other, 'hi');
    const file = await upload('submitter');
    const attached = await attach(file, other);
    const note = idOf(await approver('POST', `/data/${NOTE}`, { name: 'n' }));
    return {
      rec, node, line, file, attached, note, comment: theirs,
      reaction: await seed('sys_comment_reaction', { comment_id: theirs, user_id: me, emoji: '👍', created_by: me }),
      loose: idOf(await approver('POST', '/data/sys_comment', { thread_id: `${NOTE}:${note}`, body: 'loose' })),
      ownComment: await comment(me, 'mine'),
      removed: await attach(await upload('approver'), me),
      renamed: await attach(await upload('approver'), me),
      ownFile: await attach(await upload('approver'), me),
    };
  };

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'apr-'));
    stack = await bootStack(app as never, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, member] }),
      extraPlugins: [
        new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), new AuditPlugin(), new MCPServerPlugin(),
        new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
      ],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const who of ['submitter', 'approver', 'delegate']) {
      const token = await stack.signUp(mail(who));
      const id = String((await ql.findOne('sys_user', { where: { email: mail(who) }, ...SYS })).id);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: member.name }, SYS);
      people[who] = { token, id };
    }
    organization_id = String((await stack.contextFor(people.submitter!.token) as any).tenantId);
    ownCase = idOf(await call('approver', 'POST', `/data/${CASE}`, { name: 'home', kind: 'home' }));
    scenes.review = await open('review', 'submitter');
    scenes.plain = await open('plain', 'submitter');
    scenes.shared = await open('review', 'submitter', true);
    scenes.own = await open('review', 'approver');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    rmSync(rootDir, { recursive: true, force: true });
  });

  const requestOn = async (rec: string) =>
    String((await ql.find('sys_approval_request', { where: { object_name: CASE, record_id: rec, status: 'pending' }, ...SYS }))[0]?.id);

  /** Everything a door below could leave behind, on the record or naming it. */
  const footprint = async (s: Scene) => {
    const rows = async (object: string, where: Row, ...fields: string[]) =>
      (await ql.find(object, { where, ...SYS })).map((r: Row) => ['id', ...fields].map((f) => JSON.stringify(r[f] ?? null)).join(' ')).sort();
    const comments = await rows('sys_comment', { record_id: { $in: [s.rec, s.line, s.attached] } }, 'body', 'is_resolved');
    return {
      comments,
      reactions: await rows('sys_comment_reaction', { comment_id: s.comment }),
      attachments: await rows('sys_attachment', { parent_id: { $in: [s.rec, s.note] } }, 'file_name'),
      timeline: await rows('sys_activity', { record_id: s.rec }),
      work: [...await rows('sys_task', { record_id: s.rec }), ...await rows('sys_note', { record_id: s.rec })],
      references: [...await rows(NOTE, { about: s.rec }), ...await rows(NODE, { above: s.node }), ...await rows(LINE, { above: s.line })],
      note: await rows(NOTE, { id: s.note }, 'scan'),
      cases: await rows(CASE, {}),
      ran: await rows(LOG, {}),
    };
  };

  const mcp = async (name: string, args: Row): Promise<Answer> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { ...json('approver'), Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = (await res.json()) as any;
    const raw = String(result?.content?.[0]?.text ?? '');
    return { status: result?.isError ? 400 : 200, code: /"code":\s*"(\w+)"/.exec(raw)?.[1] ?? '', json: {}, raw };
  };
  const endpoint = async (body: Row): Promise<Answer> => {
    const res = await stack.raw('/api/v1/apps/apr/takes', { method: 'POST', headers: json('approver'), body: JSON.stringify(body) });
    return answerOf(res.status, await res.text());
  };
  const answerScreen = async (picked: string): Promise<Answer> => {
    const started = await approver('POST', '/automation/apr_asks/trigger', {});
    return approver('POST', `/automation/apr_asks/runs/${started.json.data.runId}/resume`, { inputs: { picked } });
  };

  const NOT_FOUND = '404 RECORD_NOT_FOUND';
  const NO_ACCESS = '403 RECORD_NOT_ACCESSIBLE';
  const INVALID = '400 VALIDATION_FAILED';
  /** Each door, and what it answers a person who does not read the record. */
  const DOORS: ReadonlyArray<readonly [door: string, refused: string, ask: (s: Scene) => Promise<Answer>]> = [
    ['an action on the record', NOT_FOUND, (s) => approver('POST', `/actions/${CASE}/apr_stamp`, { recordId: s.rec })],
    ['an action on the record, over MCP', '400 RECORD_NOT_FOUND', (s) => mcp('run_action', { actionName: 'apr_stamp', objectName: CASE, recordId: s.rec })],
    ['an action on a selection that holds it', NOT_FOUND, (s) => approver('POST', `/actions/${CASE}/apr_bulk`, { params: { _selectedIds: [s.rec] } })],
    ['an action that starts a flow on it', NOT_FOUND, (s) => approver('POST', `/actions/${CASE}/apr_run`, { recordId: s.rec })],
    ['an action whose param names it', NOT_FOUND, (s) => approver('POST', `/actions/${NOTE}/apr_param`, { recordId: s.note, params: { about: s.rec } })],
    ['an action whose body writes on its timeline', NOT_FOUND, (s) => approver('POST', `/actions/${NOTE}/apr_say`, { recordId: s.note, params: { target: s.rec } })],
    ['a flow start on it', NOT_FOUND, (s) => approver('POST', '/automation/apr_takes/trigger', { objectName: CASE, recordId: s.rec })],
    ['a flow start whose input names it', NOT_FOUND, (s) => approver('POST', '/automation/apr_takes/trigger', { params: { case_id: s.rec } })],
    ['a published endpoint whose input names it', NOT_FOUND, (s) => endpoint({ params: { case_id: s.rec } })],
    ['a paused screen answered with it', NOT_FOUND, (s) => answerScreen(s.rec)],
    ['a new row that looks it up', INVALID, (s) => approver('POST', `/data/${NOTE}`, { name: 'x', about: s.rec })],
    ['new rows in one call that look it up', INVALID, (s) => approver('POST', `/data/${NOTE}/createMany`, [{ name: 'x', about: s.rec }, { name: 'y', about: s.rec }])],
    ['an own row pointed at it', INVALID, (s) => approver('PATCH', `/data/${NOTE}/${s.note}`, { about: s.rec })],
    ['a new row under it in a tree', INVALID, (s) => approver('POST', `/data/${NODE}`, { name: 'x', above: s.node })],
    ['an own line under a line of it in a tree', INVALID, (s) => approver('POST', `/data/${LINE}`, { name: 'x', record: ownCase, above: s.line })],
    ['a comment on it', NO_ACCESS, (s) => approver('POST', '/data/sys_comment', { thread_id: `${CASE}:${s.rec}`, body: 'c' })],
    ['a comment on a line of it', NO_ACCESS, (s) => approver('POST', '/data/sys_comment', { thread_id: `${LINE}:${s.line}`, body: 'c' })],
    ['a comment on a file of it', NO_ACCESS, (s) => approver('POST', '/data/sys_comment', { thread_id: `sys_attachment:${s.attached}`, body: 'c' })],
    ['an own comment moved to it', NO_ACCESS, (s) => approver('PATCH', `/data/sys_comment/${s.loose}`, { thread_id: `${CASE}:${s.rec}` })],
    ['a thread on it resolved', NOT_FOUND, (s) => approver('PUT', `/comments/${s.comment}/resolution`, { resolved: true })],
    ['a reaction to a comment on it', NO_ACCESS, (s) => approver('POST', '/data/sys_comment_reaction', { comment_id: s.comment, emoji: '🎉' })],
    ['an own reaction taken back', NOT_FOUND, (s) => approver('DELETE', `/comments/reactions/${s.reaction}`)],
    ['an own comment on it removed', NOT_FOUND, (s) => approver('DELETE', `/comments/${s.ownComment}`)],
    ['an own attachment on it removed', NOT_FOUND, (s) => approver('DELETE', `/attachments/${s.removed}`)],
    ['an own attachment on it renamed', NOT_FOUND, (s) => approver('PATCH', `/attachments/${s.renamed}`, { file_name: 'b.txt' })],
    ['its file attached to an own row', INVALID, (s) => approver('POST', '/data/sys_attachment', { parent_object: NOTE, parent_id: s.note, file_id: s.file, file_name: 'c' })],
    ['its file put in a field of an own row', INVALID, (s) => approver('PATCH', `/data/${NOTE}/${s.note}`, { scan: s.file })],
    ['a task about it', INVALID, (s) => approver('POST', '/data/sys_task', { title: 't', object_name: CASE, record_id: s.rec })],
    ['a note about it', INVALID, (s) => approver('POST', '/data/sys_note', { body: 't', object_name: CASE, record_id: s.rec })],
    ['a copy of it', NOT_FOUND, (s) => approver('POST', `/data/${CASE}/${s.rec}/clone`, { name: 'copy' })],
  ];

  it('the step opens the record, its comments and its files to be read, and nothing else does', async () => {
    const { review, plain } = scenes;
    const comments = async (s: Scene) => (await approver('GET', `/data/sys_comment?thread_id=${CASE}:${s.rec}`)).json.records.length;
    expect((await approver('GET', `/data/${CASE}/${review.rec}`)).status).toBe(200);
    expect((await approver('GET', `/data/${NODE}/${review.node}`)).status).toBe(200);
    expect((await approver('GET', `/data/${LINE}/${review.line}`)).status).toBe(200);
    expect((await approver('GET', `/storage/files/${review.file}/url`)).status).toBe(200);
    expect(await comments(review)).toBe(2);
    expect((await approver('GET', `/data/${CASE}/${plain.rec}`)).status).toBe(404);
    expect((await approver('GET', `/storage/files/${plain.file}/url`)).status).toBe(403);
    expect(await comments(plain)).toBe(0);
  });

  it.each(DOORS)('%s: answered as with no step waiting, and lands for whoever reads the record by another right', async (_door, refused, ask) => {
    for (const key of ['plain', 'review'] as const) {
      const before = await footprint(scenes[key]);
      const answer = await ask(scenes[key]);
      expect.soft(`${answer.status} ${answer.code}`, `${key}: ${answer.raw}`).toBe(refused);
      expect.soft(await footprint(scenes[key]), `${key}: nothing ran or landed`).toEqual(before);
    }
    for (const key of ['shared', 'own'] as const) {
      const before = await footprint(scenes[key]);
      const answer = await ask(scenes[key]);
      expect(answer.status, `${key}: ${answer.raw}`).toBeLessThan(300);
      expect(await footprint(scenes[key]), `${key}: it ran or landed`).not.toEqual(before);
    }
  });

  it('a version of a file on it is neither uploaded nor restored, their own file included', async () => {
    for (const [key, refused] of [['plain', NOT_FOUND], ['review', '403 ATTACHMENT_PARENT_ACCESS']] as const) {
      const s = scenes[key];
      const before = await footprint(s);
      for (const attachmentId of [s.attached, s.ownFile]) {
        const { data } = (await approver('POST', '/storage/upload/presigned', { filename: 'v2.txt', mimeType: 'text/plain', size: 5, scope: 'attachments' })).json;
        const put = await stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), { method: 'PUT', headers: data.headers ?? { 'content-type': 'text/plain' }, body: 'hello' });
        expect(put.status).toBeLessThan(300);
        const uploaded = await approver('POST', '/storage/upload/complete', { fileId: data.fileId, newVersionOf: { attachmentId } });
        expect(`${uploaded.status} ${uploaded.code}`, `${key}: ${uploaded.raw}`).toBe(refused);
        const restored = await approver('POST', `/attachments/${attachmentId}/versions/1/restore`, {});
        expect(`${restored.status} ${restored.code}`, `${key}: ${restored.raw}`).toBe(refused);
      }
      expect(await footprint(s), `${key}: nothing landed`).toEqual(before);
    }
  });

  it('an import that matches the record by a field value is refused for that row, and writes and creates nothing', async () => {
    const s = await open('review', 'submitter');
    await ql.update(CASE, { name: s.rec }, { where: { id: s.rec }, ...SYS });
    const before = await ql.find(CASE, { ...SYS });
    const answer = await approver('POST', `/data/${CASE}/import`, { format: 'json', writeMode: 'upsert', matchFields: ['name'], rows: [{ name: s.rec, kind: 'x' }] });
    expect(answer.json).toMatchObject({ created: 0, updated: 0, errors: 1, results: [{ ok: false, code: 'PERMISSION_DENIED' }] });
    expect(await ql.find(CASE, { ...SYS })).toEqual(before);
  });

  it.each([
    { verb: 'approve', files: true }, { verb: 'reject', files: true }, { verb: 'comment', files: true },
    { verb: 'revise', files: false }, { verb: 'request-info', files: false }, { verb: 'reassign', files: false },
  ])('the approval itself: $verb takes a comment, and a file of their own where it takes files', async ({ verb, files }) => {
    const { rec } = await open('review', 'submitter');
    const id = await requestOn(rec);
    const file = await upload('approver');
    const answer = await approver('POST', `/approvals/requests/${id}/${verb}`, {
      comment: 'said', ...(files ? { attachments: [file] } : {}), ...(verb === 'reassign' ? { to: people.submitter!.id } : {}),
    });
    expect(answer.status, answer.raw).toBe(200);
    const [kept] = (await ql.find('sys_approval_action', { where: { request_id: id, action: verb.replace('-', '_') }, ...SYS })) as Row[];
    expect(kept).toMatchObject({ comment: 'said', actor_id: people.approver!.id });
    if (files) expect(JSON.stringify(kept!.attachments)).toContain(file);
  });

  it('a row of their own that names the record already takes an edit, and the same reference sent back, a step waiting or not', async () => {
    for (const s of [scenes.review, scenes.plain]) {
      const note = await seed(NOTE, { name: 'n', about: s.rec, owner_id: people.approver!.id, created_by: people.approver!.id });
      for (const patch of [{ name: 'edited' }, { name: 'sent back', about: s.rec }]) {
        const answer = await approver('PATCH', `/data/${NOTE}/${note}`, patch);
        expect(answer.status, answer.raw).toBe(200);
        expect(await ql.findOne(NOTE, { where: { id: note }, ...SYS })).toMatchObject({ ...patch, about: s.rec });
      }
    }
  });

  it('a hook of a write they may make reads the record under review as they read it', async () => {
    const saw = async (s: Scene) => {
      const id = idOf(await approver('POST', `/data/${NOTE}`, { name: 'n', about: scenes.own.rec, look_at: s.rec }));
      return (await ql.findOne(NOTE, { where: { id }, ...SYS })).saw;
    };
    expect(await saw(scenes.review)).toBe('review');
    expect(await saw(scenes.plain)).toBe('nothing');
  });

  it('[#46763] the page says for each reader what these doors do: only the step, or a right of their own', async () => {
    people.admin = { token: await stack.signIn(), id: '' };
    const s = await open('review', 'submitter');
    const declared = await approver('POST', '/data/sys_approval_delegation', { delegate_id: people.delegate!.id, reason: 'away' });
    expect(declared.status, declared.raw).toBeLessThan(300);
    const handedOn = idOf(await call('submitter', 'POST', `/data/${CASE}`, { name: 'away', kind: 'review' }));
    const reads = async (who: string, object: string, id: string) => {
      const page = await call(who, 'POST', `/data/${object}/${id}/page`, { readBasis: true });
      const copy = await call(who, 'POST', `/data/${object}/${id}/clone`, { name: 'copy' });
      return [page.status, page.json.data?.readBasis, copy.status < 300];
    };
    for (const [reader, who, object, id, basis] of [
      ['the approver', 'approver', CASE, s.rec, 'approval_step'],
      ['the approver, a line of the record', 'approver', LINE, s.line, 'approval_step'],
      ['a person the approver handed their steps to', 'delegate', CASE, handedOn, 'approval_step'],
      ['an approver it is shared with', 'approver', CASE, scenes.shared.rec, 'own'],
      ['an approver who owns it', 'approver', CASE, scenes.own.rec, 'own'],
      ['its owner, no step on them', 'submitter', CASE, s.rec, 'own'],
      ['an administrator', 'admin', CASE, s.rec, 'own'],
    ] as const) {
      expect(await reads(who, object, id), reader).toEqual([200, basis, basis === 'own']);
    }
    expect((await approver('POST', `/data/${CASE}/${s.rec}/page`, {})).json.data, 'a page that does not ask is told nothing').not.toHaveProperty('readBasis');
    const decided = await approver('POST', `/approvals/requests/${await requestOn(s.rec)}/approve`, { comment: 'ok' });
    expect(decided.status, decided.raw).toBe(200);
    expect(await reads('approver', CASE, s.rec), 'the approver, once they decided').toEqual([404, undefined, false]);
  });
});
