// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48407] An assistant a person signed in through the browser follows that
// person onto an object marked `access: { default: 'private' }`: read under read
// consent, write under write consent, never past the person's own grant.
//
// Against a booted stack with REAL OAuth access tokens (registration ->
// authorize with the MCP resource -> consent -> token), at the MCP door. The
// control is the person's own API key at the same door (#16549: the same person,
// the same question, two sign-ins, one answer). Five people ask: one granted
// every record verb by name, a reader with one field hidden, one with View All
// and Modify All, the platform administrator, and a member without the grant.
//
// What stays closed is held here too: transfer, export, an object behind a
// capability, and every private SYSTEM object, read from the live registry so
// that a new one is covered when it is added.

import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { StorageServicePlugin } from '@objectstack/service-storage';
import type { PluginContext } from '@objectstack/core';
import { defineStack } from '@objectstack/spec';
import { MCP_AGENT_PERMISSION_SETS } from '@objectstack/spec/ai';
import { EMBEDDER_SERVICE } from '@objectstack/spec/contracts';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { isSystem: true } as const;
const REDIRECT_URI = 'http://127.0.0.1:33419/callback';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const login = (name: string) => ({ email: `apf-${name}@verify.test`, password: 'Member-Pass-123' });
const WRITE = 'openid profile email offline_access data:read data:write actions:execute';
const READ = 'openid profile email offline_access data:read actions:execute';
const ACTIONS = 'openid profile email offline_access actions:execute';

const LEAVE = 'apf_leave'; // private, its records owned
const LINE = 'apf_line'; // public, a detail of LEAVE
const SECRET_LINE = 'apf_secret_line'; // private, a detail of LEAVE
const CAPPED = 'apf_capped'; // private, behind a capability
const VAULT = 'apf_vault'; // private, and declares itself a system object
const ROOM = 'apf_room'; // open to all, looks up LEAVE
const HIDDEN = 'hidden-value';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);
const title = () => Field.text({ label: 'Title' });
const PRIVATE = { access: { default: 'private' } };
const object = (def: any) => ObjectSchema.create(def as never);

const flow = (name: string, type: string, config: any) => ({
  name, label: name, type: 'autolaunched', status: 'active', runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'step', type, label: 'Step', config },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'step' }, { id: 'e2', source: 'step', target: 'end' }],
});
const FLOWS = [
  flow('apf_read_leave', 'get_record', { objectName: LEAVE, filter: { title: 'mine' }, outputVariable: 'found' }),
  flow('apf_make_leave', 'create_record', { objectName: LEAVE, fields: { title: 'by flow' } }),
  flow('apf_read_feed', 'get_record', { objectName: 'sys_calendar_feed', filter: { id: 'nope' }, outputVariable: 'found' }),
];
const dataset = (name: string, on: string, more: any = {}) => ({
  name, label: name, object: on, dimensions: [], measures: [{ name: 'cnt', label: 'Number of records', aggregate: 'count' }], ...more,
});

const config = defineStack({
  manifest: {
    id: 'com.dogfood.assistant-follows-person', namespace: 'apf', version: '0.0.0', type: 'app',
    name: 'Assistant follows its person', description: 'Leave requests only some people may read.',
  },
  requires: ['automation', 'knowledge', 'record-context'],
  objects: [
    object({ name: LEAVE, label: 'Leave', sharingModel: 'private', ...PRIVATE, enable: { files: true }, fields: { title: title(), days: Field.number({ label: 'Days' }), reason: Field.text({ label: 'Reason' }) } }),
    object({ name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', fields: { title: title(), leave: Field.masterDetail(LEAVE, { label: 'Leave', required: true }) } }),
    object({ name: SECRET_LINE, label: 'Secret line', sharingModel: 'controlled_by_parent', ...PRIVATE, fields: { title: title(), leave: Field.masterDetail(LEAVE, { label: 'Leave', required: true }) } }),
    object({ name: CAPPED, label: 'Capped', sharingModel: 'public_read_write', ...PRIVATE, requiredPermissions: ['apf_open_capped'], fields: { title: title() } }),
    object({ name: VAULT, label: 'Vault', sharingModel: 'public_read_write', isSystem: true, ...PRIVATE, fields: { title: title() } }),
    object({
      name: ROOM, label: 'Room', sharingModel: 'public_read_write',
      fields: { title: title(), leave: Field.lookup(LEAVE, { label: 'Leave' }) },
      actions: FLOWS.map((f) => ({
        name: `run_${f.name}`, label: f.name, type: 'flow', target: f.name, locations: ['record_page'],
        ai: { exposed: true, description: `Run the ${f.name} flow for this room on behalf of the person.` },
      })),
    }),
  ],
  flows: FLOWS,
  aiContexts: [{ name: 'apf_leave_brief', label: 'Leave', object: LEAVE, fields: ['title', 'days'] }],
  datasets: [
    dataset('apf_leaves', LEAVE),
    dataset('apf_rooms_by_leave_title', ROOM, { include: ['leave'], dimensions: [{ name: 'leave_title', label: 'Leave title', field: 'leave.title', type: 'string' }] }),
    dataset('apf_rooms_split', ROOM, { dimensions: [{ name: 'leave', label: 'Leave', field: 'leave' }] }),
    dataset('apf_feeds', 'sys_calendar_feed'),
  ],
} as never);

/** The embedder the knowledge service asks for before it serves; the store below reads no vector. */
const fixedEmbedder = {
  name: 'com.dogfood.apf-embedder', version: '0.0.0',
  init: async (ctx: PluginContext) =>
    ctx.registerService(EMBEDDER_SERVICE, { id: 'fixed', dimensions: 1, embed: async (texts: string[]) => texts.map(() => [1]) }),
};
/** A knowledge store that answers every passage it was given: what is left out is the service's doing. */
function everyPassage() {
  const passages = new Map<string, any>();
  return {
    id: 'every_passage',
    upsert: async (docs: any[]) => docs.forEach((d) => passages.set(d.id, d)),
    delete: async (gone: string[]) => gone.forEach((id) => passages.delete(id)),
    search: async () => [...passages.values()].map((d) => ({
      chunkId: `${d.id}#0`, documentId: d.id, sourceId: d.sourceId, sourceRecordId: d.sourceRecordId, sourceObject: d.sourceObject,
      title: d.title, snippet: d.content, score: 1, metadata: d.metadata, docHash: d.docHash,
    })),
  };
}

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const on = (bits: any) => ({ ...Object.fromEntries([LEAVE, LINE, SECRET_LINE, CAPPED, VAULT].map((name) => [name, bits])), [ROOM]: CRUD });
const SETS = [
  PermissionSetSchema.parse({ name: 'apf_holder', label: 'Holder', objects: on({ ...CRUD, allowTransfer: true, allowExport: true }), systemPermissions: ['apf_open_capped'] }),
  PermissionSetSchema.parse({ name: 'apf_reader', label: 'Reader', objects: on({ allowRead: true }), fields: { [`${LEAVE}.reason`]: { readable: false, editable: false } } }),
  PermissionSetSchema.parse({ name: 'apf_viewall', label: 'View all', objects: on({ ...CRUD, viewAllRecords: true, modifyAllRecords: true }) }),
  PermissionSetSchema.parse({ name: 'apf_member', label: 'Member', objects: { [ROOM]: CRUD } }),
];
const PEOPLE = ['holder', 'reader', 'viewall', 'admin', 'member'] as const;
type Person = (typeof PEOPLE)[number];

/** A real OAuth access token for `who`, with the MCP resource; each call registers a client of its own. */
async function connect(stack: VerifyStack, who: { email: string; password: string }, scope: string): Promise<string> {
  const authSvc: any = await stack.kernel.getServiceAsync('auth');
  const resource = authSvc.getMcpResourceUrl();
  const json = { 'content-type': 'application/json' };
  const reg = await stack.api('/auth/oauth2/register', {
    method: 'POST', headers: json,
    body: JSON.stringify({ client_name: 'apf assistant', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope }),
  });
  const client: any = await reg.json();
  expect(reg.status, JSON.stringify(client)).toBe(201);
  const signin = await stack.api('/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify(who) });
  const cookie = ((signin.headers as any).getSetCookie() as string[]).map((c) => c.split(';')[0]).join('; ');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const qs = new URLSearchParams({ client_id: client.client_id, redirect_uri: REDIRECT_URI, response_type: 'code', scope, state: 'st', code_challenge: challenge, code_challenge_method: 'S256', resource });
  const az = await stack.api(`/auth/oauth2/authorize?${qs}`, { headers: { cookie }, redirect: 'manual' });
  const loc = az.headers.get('location') ?? '';
  let code = new URL(loc, 'http://localhost:3000').searchParams.get('code');
  if (!code) {
    const consent = await stack.api('/auth/oauth2/consent', { method: 'POST', headers: { ...json, cookie, origin: 'http://localhost:3000' }, body: JSON.stringify({ accept: true, oauth_query: loc.slice(loc.indexOf('?')) }) });
    const cb: any = await consent.json().catch(() => null);
    code = new URL(cb?.redirect_uri ?? cb?.url).searchParams.get('code');
  }
  const tok = await stack.api('/auth/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT_URI, client_id: client.client_id, code_verifier: verifier, resource }).toString(),
  });
  const body: any = await tok.json();
  expect(tok.status, JSON.stringify(body)).toBe(200);
  return body.access_token;
}

/** One record of each kind, made for one caller. */
interface Ground { mine: string; theirs: string; room: string }
interface Door {
  door: string;
  tool: string;
  args: (ground: Ground) => Record<string, unknown>;
  /** What a served call is reduced to; `ok` when left out. */
  read?: (answer: any) => string;
  /** The assistant's answer for each person, in the order of PEOPLE. */
  answers: readonly [string, string, string, string, string];
  /** The person's own key is answered differently: one of the subtractions that stay. */
  keyDiffers?: true;
}

const DENIED = 'PERMISSION_DENIED';
const ABSENT = 'RECORD_NOT_FOUND';
const all = (a: string, member: string = DENIED): Door['answers'] => [a, a, a, a, member];
const titles = (answer: any) => rowsOf(answer).map((r) => r.title).sort().join(',') + (JSON.stringify(answer).includes(HIDDEN) ? ' +reason' : '');
const count = (answer: any) => JSON.stringify(answer).match(/"(?:cnt|n)":\s*(\d+)/)?.[1] ?? 'no figure';
const names = (wanted: readonly string[]) => (answer: any) => wanted.filter((name) => JSON.stringify(answer).includes(`"${name}"`)).join(',');
const LISTED = [LEAVE, LINE, SECRET_LINE];
const FIGURES = ['apf_leaves', 'apf_rooms_by_leave_title'];
const figure = { selection: { measures: ['cnt'] } };

/** The figure of a split by a lookup, and whether a value of the record it points to comes with it. How an unnamed row is labelled is the dataset's matter. */
const split = (answer: any) => `${count(answer)}, ${/"mine"|"theirs"/.test(JSON.stringify(answer)) || JSON.stringify(answer).includes(HIDDEN) ? 'named' : 'no value of it'}`;

const DOORS: Door[] = [
  { door: 'list_objects', tool: 'list_objects', args: () => ({}), read: names(LISTED), answers: all(LISTED.join(','), '') },
  { door: 'list_datasets', tool: 'list_datasets', args: () => ({}), read: names(FIGURES), answers: all(FIGURES.join(','), '') },
  { door: 'describe_object', tool: 'describe_object', args: () => ({ objectName: LEAVE }), answers: all('ok', 'not found') },
  { door: 'validate_expression', tool: 'validate_expression', args: () => ({ objectName: LEAVE, expression: 'record.days > 0' }), answers: all('ok', 'not found') },
  { door: 'query_records', tool: 'query_records', args: () => ({ objectName: LEAVE }), read: titles, answers: ['mine +reason', 'mine', 'mine,theirs +reason', 'mine,theirs +reason', DENIED] },
  { door: 'query_records of its public detail', tool: 'query_records', args: () => ({ objectName: LINE }), read: titles, answers: ['under mine', 'under mine', 'under mine,under theirs', 'under mine,under theirs', DENIED] },
  { door: 'query_records of its private detail', tool: 'query_records', args: () => ({ objectName: SECRET_LINE }), read: titles, answers: ['under mine', 'under mine', 'under mine,under theirs', 'under mine,under theirs', DENIED] },
  { door: 'expand from a public record', tool: 'query_records', args: () => ({ objectName: ROOM, expand: ['leave'] }), read: (a) => String(rowsOf(a)[0]?.leave?.title ?? 'the id'), answers: all('mine', 'the id') },
  { door: 'aggregate_records, a count', tool: 'aggregate_records', args: () => ({ objectName: LEAVE, aggregations: [{ function: 'count', alias: 'n' }] }), read: count, answers: ['1', '1', '2', '2', DENIED] },
  { door: 'aggregate_records, a sum', tool: 'aggregate_records', args: () => ({ objectName: LEAVE, aggregations: [{ function: 'sum', field: 'days', alias: 'n' }] }), read: count, answers: ['3', '3', '10', '10', DENIED] },
  { door: 'get_record, own', tool: 'get_record', args: (g) => ({ objectName: LEAVE, recordId: g.mine }), answers: all('ok') },
  { door: 'get_record, another\'s', tool: 'get_record', args: (g) => ({ objectName: LEAVE, recordId: g.theirs }), answers: [ABSENT, ABSENT, 'ok', 'ok', DENIED] },
  { door: 'query_dataset on it', tool: 'query_dataset', args: () => ({ datasetName: 'apf_leaves', ...figure }), read: count, answers: ['1', '1', '2', '2', 'NOT_FOUND'] },
  { door: 'query_dataset joining it', tool: 'query_dataset', args: () => ({ datasetName: 'apf_rooms_by_leave_title', ...figure }), read: count, answers: all('1', 'NOT_FOUND') },
  { door: 'query_dataset split by a lookup to it', tool: 'query_dataset', args: () => ({ datasetName: 'apf_rooms_split', selection: { measures: ['cnt'], dimensions: ['leave'] } }), read: split, answers: all('1, named', '1, no value of it') },
  { door: 'read_file', tool: 'read_file', args: (g) => ({ objectName: LEAVE, recordId: g.mine, attachmentId: 'none' }), answers: all('RESOURCE_NOT_FOUND') },
  { door: 'create_upload_link', tool: 'create_upload_link', args: (g) => ({ objectName: LEAVE, recordId: g.mine, attachments: true }), answers: ['ok', 'ATTACHMENT_PARENT_ACCESS', 'ok', 'ok', DENIED] },
  { door: 'a flow that reads it as the person', tool: 'run_action', args: (g) => ({ actionName: 'run_apf_read_leave', objectName: ROOM, recordId: g.room }), answers: all('ok', 'FLOW_FAILED') },
  { door: 'a flow that creates it as the person', tool: 'run_action', args: (g) => ({ actionName: 'run_apf_make_leave', objectName: ROOM, recordId: g.room }), answers: ['ok', 'FLOW_FAILED', 'ok', 'ok', 'FLOW_FAILED'] },
  { door: 'create_record', tool: 'create_record', args: () => ({ objectName: LEAVE, data: { title: 'new' } }), answers: ['ok', DENIED, 'ok', 'ok', DENIED] },
  { door: 'create_record naming it in a lookup', tool: 'create_record', args: (g) => ({ objectName: ROOM, data: { title: 'new', leave: g.mine } }), answers: all('ok', 'VALIDATION_FAILED') },
  { door: 'create_record of a line under own master', tool: 'create_record', args: (g) => ({ objectName: LINE, data: { title: 'new', leave: g.mine } }), answers: ['ok', DENIED, 'ok', 'ok', DENIED] },
  { door: 'create_record of a line under another\'s master', tool: 'create_record', args: (g) => ({ objectName: LINE, data: { title: 'new', leave: g.theirs } }), answers: [DENIED, DENIED, 'ok', 'ok', DENIED] },
  { door: 'update_record, own', tool: 'update_record', args: (g) => ({ objectName: LEAVE, recordId: g.mine, data: { days: 4 } }), answers: ['ok', DENIED, 'ok', 'ok', DENIED] },
  { door: 'update_record, another\'s', tool: 'update_record', args: (g) => ({ objectName: LEAVE, recordId: g.theirs, data: { days: 4 } }), answers: [ABSENT, DENIED, 'ok', 'ok', DENIED] },
  { door: 'delete_records by filter', tool: 'delete_records', args: () => ({ objectName: LEAVE, where: { title: 'new' }, confirm: true }), read: (a) => String(a.deleted), answers: ['1', '0', '1', '1', DENIED] },
  { door: 'delete_record, another\'s', tool: 'delete_record', args: (g) => ({ objectName: LEAVE, recordId: g.theirs, confirm: true }), answers: [ABSENT, DENIED, 'ok', 'ok', DENIED] },
  { door: 'delete_record, own', tool: 'delete_record', args: (g) => ({ objectName: LEAVE, recordId: g.mine, confirm: true }), answers: ['ok', DENIED, 'ok', 'ok', DENIED] },
  // What stays subtracted.
  { door: 'an object behind a capability', tool: 'query_records', args: () => ({ objectName: CAPPED }), answers: [DENIED, DENIED, DENIED, DENIED, DENIED], keyDiffers: true },
  { door: 'a private object that declares isSystem', tool: 'query_records', args: () => ({ objectName: VAULT }), answers: [DENIED, DENIED, DENIED, DENIED, DENIED], keyDiffers: true },
  { door: 'a flow that reads a system object as the person', tool: 'run_action', args: (g) => ({ actionName: 'run_apf_read_feed', objectName: ROOM, recordId: g.room }), answers: ['FLOW_FAILED', 'FLOW_FAILED', 'FLOW_FAILED', 'FLOW_FAILED', 'FLOW_FAILED'], keyDiffers: true },
  { door: 'a dataset on a system object', tool: 'query_dataset', args: () => ({ datasetName: 'apf_feeds', ...figure }), answers: ['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], keyDiffers: true },
  { door: 'a record tool on a system object', tool: 'query_records', args: () => ({ objectName: 'sys_calendar_feed' }), answers: [DENIED, DENIED, DENIED, DENIED, DENIED] },
];

describe('an assistant follows its person onto a private business object', () => {
  let stack: VerifyStack;
  let ql: any;
  let org: string;
  let prior: string | undefined;
  let serial = 0;
  const ids: Record<string, string> = {};
  const key: Record<string, Record<string, string>> = {};
  const assistant: Record<string, Record<string, string>> = {};
  let readOnly: Record<string, string>;
  let actionsOnly: Record<string, string>;

  const put = async (name: string, row: any): Promise<string> => {
    const id = `${name}_${++serial}`;
    await ql.getDriver(name).create(name, { id, organization_id: org, ...row });
    return id;
  };
  const clear = async () => {
    for (const name of [LINE, SECRET_LINE, ROOM, LEAVE]) await ql.delete(name, { where: {}, multi: true, context: SYS });
  };
  const idOf = async (email: string) => String(rowsOf(await ql.find('sys_user', { where: { email }, context: SYS }))[0]?.id);
  const keyFor = async (token: string, name: string) => {
    const made: any = await (await stack.apiAs(token, 'POST', '/keys', { name })).json();
    return { 'x-api-key': String(made?.data?.key) };
  };
  const groundFor = async (person: string): Promise<Ground> => {
    await clear();
    const me = { owner_id: ids[person], created_by: ids[person] };
    const other = { owner_id: ids.other, created_by: ids.other };
    const mine = await put(LEAVE, { title: 'mine', days: 3, reason: HIDDEN, ...me });
    const theirs = await put(LEAVE, { title: 'theirs', days: 7, reason: HIDDEN, ...other });
    for (const name of [LINE, SECRET_LINE]) {
      await put(name, { title: 'under mine', leave: mine, ...me });
      await put(name, { title: 'under theirs', leave: theirs, ...other });
    }
    return { mine, theirs, room: await put(ROOM, { title: 'room', leave: mine }) };
  };
  const call = async (credential: Record<string, string>, tool: string, args: Record<string, unknown>, read: (answer: any) => string = () => 'ok'): Promise<string> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...credential },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    const sent: any = JSON.parse(await res.text());
    const text = String(sent?.result?.content?.[0]?.text ?? sent?.error?.message ?? '');
    let answer: any = null;
    try { answer = JSON.parse(text); } catch { /* a plain sentence */ }
    if (sent?.error || sent?.result?.isError) return answer?.error?.code ?? (/not found/.test(text) ? 'not found' : text);
    return read(answer);
  };

  beforeAll(async () => {
    prior = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(config as any, {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS] }),
      extraPlugins: [
        new StorageServicePlugin({ adapter: 'local', local: { rootDir: mkdtempSync(join(tmpdir(), 'apf-')) }, bindToSettings: false }),
        new AuditPlugin(),
        fixedEmbedder,
        new MCPServerPlugin(),
      ],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const adminToken = await stack.signIn();
    org = String(rowsOf(await ql.find('sys_organization', { context: SYS }))[0]?.id);
    const signedIn = async (who: { email: string; password: string }, scope: string) => ({ Authorization: `Bearer ${await connect(stack, who, scope)}` });
    for (const person of ['holder', 'reader', 'viewall', 'member', 'other']) {
      const who = login(person);
      const token = await stack.signUp(who.email, who.password);
      ids[person] = await idOf(who.email);
      if (person === 'other') continue;
      await ql.insert('sys_user_permission_set', { user_id: ids[person], permission_set: `apf_${person}`, organization_id: org }, { context: { ...SYS, tenantId: org } });
      key[person] = await keyFor(token, person);
      assistant[person] = await signedIn(who, WRITE);
    }
    ids.admin = await idOf(ADMIN.email);
    key.admin = await keyFor(adminToken, 'admin');
    assistant.admin = await signedIn(ADMIN, WRITE);
    readOnly = await signedIn(login('holder'), READ);
    actionsOnly = await signedIn(login('holder'), ACTIONS);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (prior === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED;
    else process.env.OS_OIDC_PROVIDER_ENABLED = prior;
  });

  it.each(PEOPLE)('%s: at every door the assistant gets its table answer, and the person\'s own key the same', async (person: Person) => {
    const expected = Object.fromEntries(DOORS.map((d) => [d.door, d.answers[PEOPLE.indexOf(person)]]));
    const ask = async (credential: Record<string, string>) => {
      const ground = await groundFor(person);
      const answers: Record<string, string | undefined> = {};
      for (const { door, tool, args, read } of DOORS) answers[door] = await call(credential, tool, args(ground), read);
      return answers;
    };
    expect(await ask(assistant[person]!)).toEqual(expected);
    const own = await ask(key[person]!);
    for (const { door, keyDiffers } of DOORS) if (!keyDiffers) expect(own[door], `${door}, by key`).toBe(expected[door]);
  }, 60_000);

  it('search_knowledge and get_record_context answer the assistant what they answer the person', async () => {
    const knowledge: any = await stack.kernel.getServiceAsync('knowledge');
    const store = everyPassage();
    knowledge.registerAdapter(store.id, store);
    knowledge.registerSource({ name: 'apf_leave_text', label: 'Leave', adapter: store.id, source: { kind: 'object', object: LEAVE, content: ['title'] } });
    const found = (answer: any) => ['mine', 'theirs'].filter((t) => JSON.stringify(answer.hits).includes(t)).join(',');
    const owed: Record<Person, readonly [string, string]> = {
      holder: ['mine', ABSENT], reader: ['mine', ABSENT], viewall: ['mine,theirs', 'ok'], admin: ['mine,theirs', 'ok'], member: ['', DENIED],
    };
    for (const person of PEOPLE) {
      const { mine, theirs } = await groundFor(person);
      await knowledge.reindexSource('apf_leave_text');
      for (const [by, credential] of [['assistant', assistant[person]!], ['key', key[person]!]] as const) {
        const [passages, another] = owed[person];
        expect(await call(credential, 'search_knowledge', { query: 'leave' }, found), `${person}, ${by}, passages`).toBe(passages);
        expect(await call(credential, 'get_record_context', { objectName: LEAVE, recordId: mine }), `${person}, ${by}, own record`).toBe(person === 'member' ? DENIED : 'ok');
        expect(await call(credential, 'get_record_context', { objectName: LEAVE, recordId: theirs }), `${person}, ${by}, another's record`).toBe(another);
      }
    }
  }, 60_000);

  it('a record is handed over by its owner and never by their assistant', async () => {
    for (const person of ['holder', 'viewall', 'admin']) {
      const { mine } = await groundFor(person);
      const transfer = { objectName: LEAVE, recordId: mine, data: { owner_id: ids.other } };
      expect(await call(assistant[person]!, 'update_record', transfer), `${person}'s assistant`).toBe(DENIED);
      expect(await call(key[person]!, 'update_record', transfer), `${person}'s key`).toBe('ok');
    }
  });

  it('the private-object rule applies to agent principals only', async () => {
    const who = login('carrier');
    const token = await stack.signUp(who.email, who.password);
    const carrier = await idOf(who.email);
    for (const name of ['apf_member', 'mcp_agent_data_write']) await put('sys_user_permission_set', { user_id: carrier, permission_set: name });
    const own = await keyFor(token, 'carrier');
    await groundFor('holder');
    expect(await call(own, 'query_records', { objectName: LINE }), 'the set is in force').toBe('ok');
    expect(await call(own, 'query_records', { objectName: LEAVE })).toBe(DENIED);
    expect(await call(own, 'create_record', { objectName: LEAVE, data: { title: 'new' } })).toBe(DENIED);
    expect(await call(assistant.holder!, 'query_records', { objectName: LEAVE }, titles), 'an assistant, beside it').toBe('mine +reason');
  }, 30_000);

  it('read consent reads as the person and writes nothing', async () => {
    const { mine, room } = await groundFor('holder');
    expect(await call(readOnly, 'query_records', { objectName: LEAVE }, titles)).toBe('mine +reason');
    for (const [tool, args] of [
      ['create_record', { objectName: LEAVE, data: { title: 'new' } }],
      ['update_record', { objectName: LEAVE, recordId: mine, data: { days: 4 } }],
      ['delete_record', { objectName: LEAVE, recordId: mine, confirm: true }],
    ] as const) expect(await call(readOnly, tool, args), tool).toBe('not found');
    expect(await call(readOnly, 'run_action', { actionName: 'run_apf_make_leave', objectName: ROOM, recordId: room })).toBe('FLOW_FAILED');
    expect(await ql.count(LEAVE, { context: SYS })).toBe(2);
  });

  it('without data consent no record tool is served', async () => {
    await groundFor('holder');
    for (const tool of ['query_records', 'get_record', 'create_record']) expect(await call(actionsOnly, tool, { objectName: LEAVE }), tool).toBe('not found');
  });

  it('a private system object takes nothing from the wildcard, and nothing private is exported', async () => {
    const security: any = await stack.kernel.getServiceAsync('security');
    const isPrivate = Object.values<any>(ql.getConfigs()).filter((s) => s?.access?.default === 'private');
    const system = isPrivate.filter((s) => s.name.startsWith('sys_') || s.isSystem === true).map((s) => String(s.name));
    expect(system).toEqual(expect.arrayContaining(['sys_calendar_feed', 'sys_personal_view', 'sys_secret', VAULT]));
    const refused = async (run: () => Promise<unknown>) => { try { await run(); return 'served'; } catch (e: any) { return e?.code; } };
    for (const person of ['admin', 'holder']) for (const name of MCP_AGENT_PERMISSION_SETS) {
      const context = () => ({
        userId: `mcp:${person}`, principalKind: 'agent', positions: [], permissions: [name],
        onBehalfOf: { userId: ids[person], principalKind: 'human' }, tenantId: org, accessible_org_ids: [org],
      });
      const entries = securityDefaultPermissionSets.find((set) => set.name === name)!.objects;
      for (const object of system) {
        const at = `${person}, ${name}, ${object}`;
        if (!entries[object]) {
          expect(await refused(() => ql.find(object, { limit: 1, context: context() })), at).toBe(DENIED);
          expect(await security.canReadObject(object, context()), at).toBe(false);
        }
        expect(await refused(() => ql.insert(object, { title: 'x' }, { context: context() })), at).toBe(DENIED);
        expect(await refused(() => ql.update(object, { id: 'nope', title: 'x' }, { context: context() })), at).toBe(DENIED);
        expect(await refused(() => ql.delete(object, { where: { id: 'nope' }, context: context() })), at).toBe(DENIED);
      }
      for (const { name: object } of isPrivate) expect(await security.canExport(object, context()), `${person}, ${name}, export ${object}`).toBe(false);
    }
  }, 60_000);
});
