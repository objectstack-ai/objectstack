// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0090 D10] An assistant a person connected with write access changes and
// deletes the records that person may change and delete, and no other: the
// scope the token carries only takes away.
//
// Against a booted stack with REAL OAuth access tokens (registration →
// authorize with the MCP resource → consent → token). Every question is asked
// twice, each time about a record of its own: by the person at the REST data
// door, and by their assistant at the MCP door (`update_record`,
// `delete_record`).
//
//   - a manager whose write scope is `company`, on a colleague's record;
//   - a worker, whose write scope is their own records, on a colleague's
//     record shared with them for editing, shared for reading, and not shared;
//   - a flow the assistant starts, which runs with the same two bounds;
//   - an assistant with read access alone, which changes nothing;
//   - what follows the right to change a record: a file attached to it, and a
//     comment on it that somebody else wrote taken away. Both gates ask the
//     access explanation whether the record may be changed.

import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { isSystem: true } as const;
const CASE = 'darw_case';
const REDIRECT_URI = 'http://127.0.0.1:33419/callback';
const MANAGER = { email: 'darw-manager@verify.test', password: 'Member-Pass-123' };
const WORKER = { email: 'darw-worker@verify.test', password: 'Member-Pass-123' };
const COLLEAGUE = { email: 'darw-colleague@verify.test', password: 'Member-Pass-123' };
const WRITE_SCOPE = 'openid profile email offline_access data:read data:write actions:execute';
const READ_SCOPE = 'openid profile email offline_access data:read actions:execute';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);

const EDIT_FLOW = 'darw_edit_case';
const MODERATE_FLOW = 'darw_moderate_case';
const caseObject = ObjectSchema.create({
  name: CASE, label: 'Case', sharingModel: 'private', enable: { files: true },
  fields: { title: Field.text({ label: 'Title' }), status: Field.text({ label: 'Status' }) },
  actions: [{
    name: 'run_edit_case', label: 'Close this case', type: 'flow', target: EDIT_FLOW, locations: ['record_page'],
    ai: { exposed: true, description: 'Close this case and everything it needs for that.' },
  }, {
    name: 'run_moderate_case', label: 'Clear the comments', type: 'flow', target: MODERATE_FLOW, locations: ['record_page'],
    ai: { exposed: true, description: 'Take away the comments on this case, whoever wrote them.' },
  }],
} as never);
const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.delegated-agent-record-write', namespace: 'darw', version: '0.0.0', type: 'app',
    name: 'Delegated agent record write', description: 'A manager, a worker and their assistants.',
  },
  requires: ['automation'],
  objects: [caseObject],
  flows: [{
    name: EDIT_FLOW, label: 'Close a case', type: 'autolaunched', status: 'active', runAs: 'user',
    variables: [{ name: 'recordId', type: 'text', isInput: true, isOutput: false }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'up', type: 'update_record', label: 'Close', config: { objectName: CASE, filter: { id: { dialect: 'cel', source: 'recordId' } }, fields: { status: 'by flow' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'up' }, { id: 'e2', source: 'up', target: 'end' }],
  }, {
    name: MODERATE_FLOW, label: 'Clear the comments', type: 'autolaunched', status: 'active', runAs: 'user',
    variables: [{ name: 'recordId', type: 'text', isInput: true, isOutput: false }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'del', type: 'delete_record', label: 'Clear', config: { objectName: 'sys_comment', filter: { id: { dialect: 'cel', source: "'comment_' + recordId" } } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'del' }, { id: 'e2', source: 'del', target: 'end' }],
  }],
} as never);

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const managerSet = PermissionSetSchema.parse({
  name: 'darw_manager', label: 'Case manager', objects: { [CASE]: { ...CRUD, readScope: 'company', writeScope: 'company' }, sys_comment: CRUD },
});
const workerSet = PermissionSetSchema.parse({
  name: 'darw_worker', label: 'Case worker', objects: { [CASE]: { ...CRUD, readScope: 'org', writeScope: 'own' }, sys_comment: CRUD },
});

/** A real OAuth access token for `who`, with the MCP resource; each call registers a client of its own. */
async function connect(stack: VerifyStack, who: { email: string; password: string }, scope: string): Promise<string> {
  const authSvc: any = await stack.kernel.getServiceAsync('auth');
  const resource = authSvc.getMcpResourceUrl();
  const json = { 'content-type': 'application/json' };
  const reg = await stack.api('/auth/oauth2/register', {
    method: 'POST', headers: json,
    body: JSON.stringify({ client_name: 'darw probe', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope }),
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

/** What a request did to the one record it named, as the store shows it, and the refusal's code. */
interface Answer { done: boolean; code: string | undefined }

describe('[ADR-0090 D10] an assistant with write access changes and deletes what its person may, at the MCP door', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization: string;
  let priorOidc: string | undefined;
  let files: string;
  const ids: Record<string, string> = {};
  const sessions: Record<string, string> = {};
  const assistants: Record<string, string> = {};
  let n = 0;

  /** A case somebody else owns and made, shared with `share.with` at a level or not at all. */
  const colleaguesCase = async (share?: { with: string; level: 'read' | 'edit' }): Promise<string> => {
    const id = `darw_case_${++n}`;
    const driver = ql.getDriver(CASE);
    await driver.create(CASE, { id, title: id, status: 'open', owner_id: ids.colleague, created_by: ids.colleague, organization_id: organization });
    if (share) {
      await driver.create('sys_record_share', {
        id: `share_${id}`, grant_key: `share_${id}`, object_name: CASE, record_id: id, recipient_type: 'user', recipient_id: ids[share.with],
        access_level: share.level, source: 'manual', organization_id: organization,
      });
    }
    return id;
  };
  const stored = async (id: string) => rowsOf(await ql.find(CASE, { where: { id }, context: SYS }))[0];
  const answered = async (verb: 'update' | 'delete' | 'flow', id: string, body: any): Promise<Answer> => {
    const row = await stored(id);
    return { done: verb === 'delete' ? !row : row?.status !== 'open', code: body?.code ?? body?.error?.code };
  };
  const asPerson = async (who: string, verb: 'update' | 'delete', id: string): Promise<Answer> => {
    const res = verb === 'update'
      ? await stack.apiAs(sessions[who]!, 'PATCH', `/data/${CASE}/${id}`, { status: 'by hand' })
      : await stack.apiAs(sessions[who]!, 'DELETE', `/data/${CASE}/${id}`);
    return answered(verb, id, await res.json().catch(() => undefined));
  };
  const callTool = async (token: string, name: string, args: Record<string, unknown>): Promise<any> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const parsed: any = JSON.parse(await res.text());
    const content = parsed?.result?.content?.[0]?.text;
    try { return content ? JSON.parse(content) : parsed; } catch { return { text: content }; }
  };
  const asAssistant = async (who: string, verb: 'update' | 'delete', id: string): Promise<Answer> =>
    answered(verb, id, verb === 'update'
      ? await callTool(assistants[who]!, 'update_record', { objectName: CASE, recordId: id, data: { status: 'by assistant' } })
      : await callTool(assistants[who]!, 'delete_record', { objectName: CASE, recordId: id, confirm: true }));

  beforeAll(async () => {
    priorOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    files = mkdtempSync(join(tmpdir(), 'darw-files-'));
    stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, managerSet, workerSet] }),
      extraPlugins: [new StorageServicePlugin({ adapter: 'local', local: { rootDir: files }, bindToSettings: false }), new AuditPlugin(), new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    organization = rowsOf(await ql.find('sys_organization', { context: SYS }))[0]?.id;
    for (const [name, who, set] of [['manager', MANAGER, managerSet], ['worker', WORKER, workerSet], ['colleague', COLLEAGUE, workerSet]] as const) {
      sessions[name] = await stack.signUp(who.email, who.password);
      ids[name] = String(rowsOf(await ql.find('sys_user', { where: { email: who.email }, context: SYS }))[0]?.id);
      await ql.insert('sys_user_permission_set', { user_id: ids[name], permission_set: set.name, organization_id: organization }, { context: { ...SYS, tenantId: organization } });
    }
    assistants.manager = await connect(stack, MANAGER, WRITE_SCOPE);
    assistants.worker = await connect(stack, WORKER, WRITE_SCOPE);
    assistants.reader = await connect(stack, MANAGER, READ_SCOPE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (files) rmSync(files, { recursive: true, force: true });
    if (priorOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorOidc;
  });

  /** One question, about two records alike: the person's answer, then the assistant's. */
  const both = async (who: string, verb: 'update' | 'delete', share?: { with: string; level: 'read' | 'edit' }) =>
    ({ person: await asPerson(who, verb, await colleaguesCase(share)), assistant: await asAssistant(who, verb, await colleaguesCase(share)) });

  it.each(['update', 'delete'] as const)('the write scope `company`: %s of a colleague\'s record', async (verb) => {
    const { person, assistant } = await both('manager', verb);
    expect(person).toEqual({ done: true, code: undefined });
    expect(assistant).toEqual({ done: true, code: undefined });
  });

  it('a share for editing: the record is changed, and never deleted', async () => {
    const share = { with: 'worker', level: 'edit' } as const;
    const update = await both('worker', 'update', share);
    expect(update.person.done).toBe(true);
    expect(update.assistant.done).toBe(true);
    const remove = await both('worker', 'delete', share);
    expect(remove.person).toEqual({ done: false, code: 'PERMISSION_DENIED' });
    expect(remove.assistant).toEqual(remove.person);
  });

  it.each([
    ['update', 'not shared', undefined], ['delete', 'not shared', undefined],
    ['update', 'shared for reading', { with: 'worker', level: 'read' }], ['delete', 'shared for reading', { with: 'worker', level: 'read' }],
  ] as const)('%s of a colleague\'s record %s is refused to both', async (verb, _how, share) => {
    const { person, assistant } = await both('worker', verb, share);
    expect(person).toEqual({ done: false, code: 'PERMISSION_DENIED' });
    expect(assistant).toEqual(person);
  });

  it('a flow the assistant starts writes with the same two bounds', async () => {
    const run = async (who: string) => {
      const id = await colleaguesCase();
      const answer = await callTool(assistants[who]!, 'run_action', { actionName: 'run_edit_case', objectName: CASE, recordId: id });
      return answered('flow', id, answer);
    };
    expect((await run('manager')).done).toBe(true);
    expect((await run('worker')).done).toBe(false);
  });

  it('an assistant with read access changes nothing its person may change', async () => {
    for (const verb of ['update', 'delete'] as const) {
      expect((await asAssistant('reader', verb, await colleaguesCase())).done).toBe(false);
    }
  });

  /** Puts a file on the case, by the door each has: the record page's upload, or the link an assistant is given. */
  const attach = async (who: string, by: 'person' | 'assistant', id: string): Promise<Answer> => {
    const at = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
    let body: any;
    if (by === 'person') {
      const presigned: any = await (await stack.apiAs(sessions[who]!, 'POST', '/storage/upload/presigned', { filename: 'n.txt', mimeType: 'text/plain', size: 5, scope: 'attachments' })).json();
      await stack.raw(at(String(presigned.data.uploadUrl)), { method: 'PUT', headers: presigned.data.headers ?? { 'content-type': 'text/plain' }, body: 'hello' });
      body = await (await stack.apiAs(sessions[who]!, 'POST', '/storage/upload/complete', { fileId: presigned.data.fileId, attachTo: { parentObject: CASE, parentId: id } })).json();
    } else {
      body = await callTool(assistants[who]!, 'create_upload_link', { objectName: CASE, recordId: id, attachments: true });
      if (body?.url) {
        const put = await stack.raw(at(String(body.url)), { method: 'PUT', headers: { 'content-type': 'text/plain', 'x-file-name': 'n.txt', Authorization: `Bearer ${sessions[who]}` }, body: 'hello' });
        body = await put.json();
      }
    }
    const links = rowsOf(await ql.find('sys_attachment', { where: { parent_id: id }, context: SYS }));
    for (const link of links) expect(String(link.uploaded_by)).toBe(ids[who]);
    return { done: links.length === 1, code: body?.code ?? body?.error?.code };
  };
  /** Takes away the comment a colleague wrote on the case. */
  const moderate = async (who: string, by: 'person' | 'assistant', id: string): Promise<{ done: boolean }> => {
    await ql.getDriver('sys_comment').create('sys_comment', { id: `comment_${id}`, thread_id: `${CASE}:${id}`, body: 'Hello', author_id: ids.colleague, created_by: ids.colleague, organization_id: organization });
    if (by === 'person') await stack.apiAs(sessions[who]!, 'DELETE', `/data/sys_comment/comment_${id}`);
    else await callTool(assistants[who]!, 'run_action', { actionName: 'run_moderate_case', objectName: CASE, recordId: id });
    return { done: rowsOf(await ql.find('sys_comment', { where: { id: `comment_${id}` }, context: SYS })).length === 0 };
  };

  it.each([
    ['the write scope `company`', 'manager', undefined, true],
    ['a share for editing', 'worker', { with: 'worker', level: 'edit' }, true],
    ['a share for reading', 'worker', { with: 'worker', level: 'read' }, false],
  ] as const)('%s: a file on a colleague\'s record, and a colleague\'s comment on it', async (_how, who, share, may) => {
    for (const by of ['person', 'assistant'] as const) {
      expect.soft(await attach(who, by, await colleaguesCase(share)), `${by}: a file`).toEqual({ done: may, code: may ? undefined : 'ATTACHMENT_PARENT_ACCESS' });
      expect.soft(await moderate(who, by, await colleaguesCase(share)), `${by}: a comment`).toEqual({ done: may });
    }
  });
});
