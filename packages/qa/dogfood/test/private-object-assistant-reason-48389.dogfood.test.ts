// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An assistant a person signed in through the browser reaches no object marked
// `access: { default: 'private' }`, whatever the person holds: the ceiling sets
// grant by `'*'`, and a `'*'` without View All does not cover such an object
// (ADR-0066 D2, ADR-0090 D10). That is meant. What this file holds is the
// ANSWER: the reason is given where the person could read the object themselves
// and the ceiling alone closes it, and nowhere else.
//
// Against a booted stack with REAL OAuth access tokens (registration →
// authorize with the MCP resource → consent → token), at the MCP door. Three
// askers — a person whose permission set grants the object by name, a platform
// administrator, and a member without the grant — and, beside the object, a
// name that exists nowhere. For the member, and for the made-up name, every
// answer stays what it was.
//
// Two more answers belong to an OPEN object that looks up the private one: a
// dataset split by that lookup, which reads the private records for their
// names, and a write that names one of them.

import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { isSystem: true } as const;
const LEAVE = 'apr_leave';
const ROOM = 'apr_room';
const LEAVE_FIGURES = 'apr_leave_figures';
const BOOKED_FIGURES = 'apr_room_leave_figures';
const ROOMS_BY_LEAVE = 'apr_rooms_by_leave';
const MADE_UP = 'apr_nowhere';
const REDIRECT_URI = 'http://127.0.0.1:33419/callback';
const HOLDER = { email: 'apr-holder@verify.test', password: 'Member-Pass-123' };
const READER = { email: 'apr-reader@verify.test', password: 'Member-Pass-123' };
const MEMBER = { email: 'apr-member@verify.test', password: 'Member-Pass-123' };
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const WRITE_SCOPE = 'openid profile email offline_access data:read data:write actions:execute';
const ACTIONS_SCOPE = 'openid profile email offline_access actions:execute';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.assistant-private-reason', namespace: 'apr', version: '0.0.0', type: 'app',
    name: 'Assistant and private records', description: 'A leave balance no assistant may read.',
  },
  objects: [
    ObjectSchema.create({
      name: LEAVE, label: 'Leave balance', sharingModel: 'private', access: { default: 'private' },
      fields: {
        title: Field.text({ label: 'Title' }),
        days: Field.number({ label: 'Days' }),
        room: Field.lookup(ROOM, { label: 'Room' }),
      },
    } as never),
    ObjectSchema.create({
      name: ROOM, label: 'Room', sharingModel: 'public_read_write',
      fields: { title: Field.text({ label: 'Title' }), leave: Field.lookup(LEAVE, { label: 'Leave' }) },
    } as never),
  ],
  datasets: [
    {
      name: LEAVE_FIGURES, label: 'Leave figures', object: LEAVE,
      dimensions: [{ name: 'title', label: 'Title', field: 'title', type: 'string' }],
      measures: [{ name: 'days_left', label: 'Days left', aggregate: 'sum', field: 'days' }],
    },
    {
      // An open object that joins the private one.
      name: BOOKED_FIGURES, label: 'Rooms by leave', object: ROOM, include: ['leave'],
      dimensions: [{ name: 'leave_title', label: 'Leave', field: 'leave.title', type: 'string' }],
      measures: [{ name: 'rooms', label: 'Rooms', aggregate: 'count' }],
    },
    {
      // An open object split by its own lookup to the private one.
      name: ROOMS_BY_LEAVE, label: 'Rooms by leave record', object: ROOM,
      dimensions: [{ name: 'leave', label: 'Leave', field: 'leave' }],
      measures: [{ name: 'rooms', label: 'Rooms', aggregate: 'count' }],
    },
  ],
} as never);

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const holderSet = PermissionSetSchema.parse({ name: 'apr_holder', label: 'Leave, all rights', objects: { [LEAVE]: CRUD, [ROOM]: CRUD } });
const readerSet = PermissionSetSchema.parse({ name: 'apr_reader', label: 'Leave, read only', objects: { [LEAVE]: { allowRead: true }, [ROOM]: CRUD } });
const memberSet = PermissionSetSchema.parse({ name: 'apr_member', label: 'Rooms only', objects: { [ROOM]: CRUD } });

/** A real OAuth access token for `who`, with the MCP resource; each call registers a client of its own. */
async function connect(stack: VerifyStack, who: { email: string; password: string }, scope: string): Promise<string> {
  const authSvc: any = await stack.kernel.getServiceAsync('auth');
  const resource = authSvc.getMcpResourceUrl();
  const json = { 'content-type': 'application/json' };
  const reg = await stack.api('/auth/oauth2/register', {
    method: 'POST', headers: json,
    body: JSON.stringify({ client_name: 'apr probe', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope }),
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

/** One call, its arguments built for the object or dataset it names. */
type Call = readonly [tool: string, args: (name: string) => Record<string, unknown>];
const OBJECT_CALLS: readonly Call[] = [
  ['describe_object', (objectName) => ({ objectName })],
  ['query_records', (objectName) => ({ objectName })],
  ['aggregate_records', (objectName) => ({ objectName, aggregations: [{ function: 'count', alias: 'n' }] })],
  ['get_record', (objectName) => ({ objectName, recordId: 'apr_leave_1' })],
  ['create_record', (objectName) => ({ objectName, data: { title: 'By the assistant' } })],
  ['update_record', (objectName) => ({ objectName, recordId: 'apr_leave_1', data: { title: 'By the assistant' } })],
  ['delete_record', (objectName) => ({ objectName, recordId: 'apr_leave_1', confirm: true })],
];
const DATASET_CALL: Call = ['query_dataset', (datasetName) => ({ datasetName, selection: { measures: [datasetName === BOOKED_FIGURES ? 'rooms' : 'days_left'] } })];

/** The open object's own rows, split by its lookup to the private one. */
const SPLIT_BY_LEAVE: Call = ['query_dataset', (datasetName) => ({ datasetName, selection: { measures: ['rooms'], dimensions: ['leave'] } })];
/** Writes of the open object that name a record of the private one. */
const namingLeave = (leave: string): readonly Call[] => [
  ['create_record', (objectName) => ({ objectName, data: { title: 'By the assistant', leave } })],
  ['update_record', (objectName) => ({ objectName, recordId: 'apr_room_free', data: { leave } })],
];

const READS = OBJECT_CALLS.slice(0, 4);
const WRITES = OBJECT_CALLS.slice(4);

const say = (key: string, locale = 'en') => BUILTIN_OPERATION_MESSAGES[locale]![key]!;
type Answer = { isError: boolean; text: string };
const refused = (message: string, code = 'PERMISSION_DENIED', status = 403): Answer => ({ isError: true, text: JSON.stringify({ error: { code, message, status } }) });
const invalid = (message: string): Answer => ({ isError: true, text: JSON.stringify({ error: { code: 'VALIDATION_FAILED', message } }) });
const notFoundLeave = (id: string) => invalid(`Leave: no ${LEAVE} record that you have permission to read has id "${id}"`);

/** Why: the reason, in each door's own shape. `describe_object` has no code to keep. */
const reasonFor = ([tool]: Call): Answer => (
  tool === 'describe_object' ? { isError: true, text: say('agent_private_object') }
    : tool === 'query_dataset' ? refused(say('agent_private_object'), 'NOT_FOUND', 404)
      : refused(say('agent_private_object'))
);
/** What the same call answered before this file, and still does wherever the reason is not given. */
const withoutReason = ([tool]: Call, name: string): Answer => (
  tool === 'describe_object' ? { isError: true, text: `Object "${name}" not found` }
    : tool === 'query_dataset' ? refused(`Dataset "${name}" not found.`, 'NOT_FOUND', 404)
      : refused(say('permission_denied'))
);

describe('an assistant signed in through the browser, and an object marked private', () => {
  let stack: VerifyStack;
  let priorOidc: string | undefined;
  const assistants: Record<string, string> = {};
  const keys: Record<string, string> = {};

  const callTool = async (auth: Record<string, string>, [name, args]: Call, target: string): Promise<{ isError: boolean; text: string }> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...auth },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args(target) } }),
    });
    const parsed: any = JSON.parse(await res.text());
    return { isError: parsed?.result?.isError === true, text: String(parsed?.result?.content?.[0]?.text ?? JSON.stringify(parsed)) };
  };

  beforeAll(async () => {
    priorOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, holderSet, readerSet, memberSet] }),
      extraPlugins: [new MCPServerPlugin()],
    });
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    const organization = rowsOf(await ql.find('sys_organization', { context: SYS }))[0]?.id;
    for (const [name, who, set] of [['holder', HOLDER, holderSet], ['reader', READER, readerSet], ['member', MEMBER, memberSet]] as const) {
      const session = await stack.signUp(who.email, who.password);
      const id = String(rowsOf(await ql.find('sys_user', { where: { email: who.email }, context: SYS }))[0]?.id);
      await ql.insert('sys_user_permission_set', { user_id: id, permission_set: set.name, organization_id: organization }, { context: { ...SYS, tenantId: organization } });
      assistants[name] = await connect(stack, who, WRITE_SCOPE);
      if (name === 'holder') await ql.getDriver(LEAVE).create(LEAVE, { id: 'apr_leave_1', title: 'Mine', days: 12, owner_id: id, created_by: id, organization_id: organization });
      const minted: any = await (await stack.apiAs(session, 'POST', '/keys', { name: `apr-${name}` })).json();
      keys[name] = String(minted?.data?.key);
    }
    const room = { title: 'Room', organization_id: organization };
    await ql.getDriver(ROOM).create(ROOM, { ...room, id: 'apr_room_free' });
    await ql.getDriver(ROOM).create(ROOM, { ...room, id: 'apr_room_booked', leave: 'apr_leave_1' });
    assistants.admin = await connect(stack, ADMIN, WRITE_SCOPE);
    assistants.holderActionsOnly = await connect(stack, HOLDER, ACTIONS_SCOPE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorOidc;
  });

  const asAssistant = (who: string) => ({ Authorization: `Bearer ${assistants[who]}` });
  const asKey = (who: string) => ({ 'x-api-key': keys[who]! });

  describe('the person could do it themselves', () => {
    it.each(['holder', 'admin'])('%s: each refused call names the reason, with the code and the status it had', async (who) => {
      // The schema of a private object is served to an administrator's assistant.
      for (const call of who === 'admin' ? OBJECT_CALLS.slice(1) : OBJECT_CALLS) {
        expect(await callTool(asAssistant(who), call, LEAVE), call[0]).toEqual(reasonFor(call));
      }
    });

    it.each(['holder', 'admin', 'reader'])('%s: so does a dataset on it, and one that joins it', async (who) => {
      for (const dataset of [LEAVE_FIGURES, BOOKED_FIGURES]) expect(await callTool(asAssistant(who), DATASET_CALL, dataset), dataset).toEqual(reasonFor(DATASET_CALL));
    });

    it('a person who may only read it: the reads name the reason, the writes stay as they were', async () => {
      for (const call of READS) expect(await callTool(asAssistant('reader'), call, LEAVE), call[0]).toEqual(reasonFor(call));
      for (const call of WRITES) expect(await callTool(asAssistant('reader'), call, LEAVE), call[0]).toEqual(withoutReason(call, LEAVE));
    });

    it.each(['holder', 'admin', 'reader'])('%s: an open object split by its lookup to the private one', async (who) => {
      expect(await callTool(asAssistant(who), SPLIT_BY_LEAVE, ROOMS_BY_LEAVE)).toEqual(refused(say('agent_private_object')));
    });

    it.each(['holder', 'admin', 'reader'])('%s: a create or an update that names a private record, whatever id it names', async (who) => {
      for (const leave of ['apr_leave_1', 'apr_leave_nope']) {
        for (const call of namingLeave(leave)) {
          expect(await callTool(asAssistant(who), call, ROOM), `${call[0]} ${leave}`).toEqual(invalid(`Leave: this value cannot be set. ${say('agent_private_object')}`));
        }
      }
      expect(await callTool({ ...asAssistant(who), 'Accept-Language': 'zh-CN' }, namingLeave('apr_leave_1')[0]!, ROOM)).toEqual(invalid(`Leave:无法设置此值。${say('agent_private_object', 'zh-CN')}`));
    });

    it('in the language of the request, and validate_expression too', async () => {
      const call = OBJECT_CALLS[1]!;
      expect(await callTool({ ...asAssistant('holder'), 'Accept-Language': 'zh-CN' }, call, LEAVE)).toEqual(refused(say('agent_private_object', 'zh-CN')));
      const validate: Call = ['validate_expression', (objectName) => ({ objectName, expression: '1 > 0' })];
      expect(await callTool(asAssistant('holder'), validate, LEAVE)).toEqual({ isError: true, text: say('agent_private_object') });
      expect(await callTool(asAssistant('member'), validate, LEAVE)).toEqual({ isError: true, text: `Object "${LEAVE}" not found` });
    });

    it('a read with `expand` names it too, and a call refused for its own fault keeps that fault', async () => {
      const expand: Call = ['query_records', (objectName) => ({ objectName, expand: ['room'] })];
      const faulty: Call = ['query_records', (objectName) => ({ objectName, fields: ['no_such_field'] })];
      const answers = async (call: Call) => {
        const [holder, member] = [await callTool(asAssistant('holder'), call, LEAVE), await callTool(asAssistant('member'), call, LEAVE)];
        return { holder: JSON.parse(holder.text), member: JSON.parse(member.text) };
      };
      const expanded = await answers(expand);
      expect(expanded.holder.error).toEqual({ code: 'OBJECT_NOT_FOUND', message: say('agent_private_object'), status: 404 });
      expect(expanded.member.error).toEqual({ code: 'OBJECT_NOT_FOUND', message: `Object '${LEAVE}' named in 'expand' is not served to you, so nothing was read.`, status: 404 });
      const faults = await answers(faulty);
      expect(faults.holder.error).toMatchObject({ code: 'INVALID_FIELD', status: 400 });
      expect(faults.holder).toEqual(faults.member);
      expect(faults.holder.notRecorded).toEqual({ object: LEAVE });
    });

    it('names neither an object nor a way around it', () => {
      for (const [locale, catalog] of Object.entries(BUILTIN_OPERATION_MESSAGES)) {
        expect(catalog.agent_private_object, locale).toBeTruthy();
        expect(catalog.agent_private_object, locale).not.toMatch(/\{\{|api/i);
      }
    });
  });

  describe('every other case keeps its answer', () => {
    it('a member without the grant: every answer is what it was', async () => {
      for (const call of OBJECT_CALLS) expect(await callTool(asAssistant('member'), call, LEAVE), call[0]).toEqual(withoutReason(call, LEAVE));
    });

    it('describe_object and query_dataset, for a made-up name and for everybody', async () => {
      const describeCall = OBJECT_CALLS[0]!;
      for (const who of ['holder', 'reader', 'admin', 'member']) {
        expect(await callTool(asAssistant(who), describeCall, MADE_UP), who).toEqual(withoutReason(describeCall, MADE_UP));
        expect(await callTool(asAssistant(who), DATASET_CALL, MADE_UP), who).toEqual(withoutReason(DATASET_CALL, MADE_UP));
      }
      expect(await callTool(asAssistant('member'), describeCall, LEAVE)).toEqual(withoutReason(describeCall, LEAVE));
      for (const dataset of [LEAVE_FIGURES, BOOKED_FIGURES]) expect(await callTool(asAssistant('member'), DATASET_CALL, dataset), dataset).toEqual(withoutReason(DATASET_CALL, dataset));
    });

    it('a split by the lookup, and a write that names a record through it', async () => {
      for (const auth of [asAssistant('member'), asKey('member')]) expect(await callTool(auth, SPLIT_BY_LEAVE, ROOMS_BY_LEAVE)).toEqual(refused(say('permission_denied')));
      // The one private record is the holder's own, so the reader's own key names none either.
      for (const auth of [asAssistant('member'), asKey('member'), asKey('reader')]) {
        for (const leave of ['apr_leave_1', 'apr_leave_nope']) {
          for (const call of namingLeave(leave)) expect(await callTool(auth, call, ROOM), `${call[0]} ${leave}`).toEqual(notFoundLeave(leave));
        }
      }
      for (const call of namingLeave('apr_leave_nope')) expect(await callTool(asKey('holder'), call, ROOM), call[0]).toEqual(notFoundLeave('apr_leave_nope'));
      for (const call of namingLeave('apr_leave_1')) expect((await callTool(asKey('holder'), call, ROOM)).isError, call[0]).toBe(false);
      for (const who of ['holder', 'reader']) expect((await callTool(asKey(who), SPLIT_BY_LEAVE, ROOMS_BY_LEAVE)).isError, who).toBe(false);
    });

    it('the record tools, for a made-up object and a person with the grant or without', async () => {
      for (const call of OBJECT_CALLS.slice(1)) {
        const [holder, member] = [await callTool(asAssistant('holder'), call, MADE_UP), await callTool(asAssistant('member'), call, MADE_UP)];
        expect(holder, call[0]).toEqual(member);
        expect(JSON.parse(holder.text).error, call[0]).toEqual({ code: 'OBJECT_NOT_FOUND', message: `Object '${MADE_UP}' not found`, status: 404 });
      }
    });
  });

  it('an API key acts as the person: served with the grant, refused without it as before', async () => {
    for (const who of ['holder', 'reader']) {
      // The one record is the holder's own, so the reader has none to get by id.
      for (const call of who === 'holder' ? READS : READS.slice(0, 3)) expect((await callTool(asKey(who), call, LEAVE)).isError, `${who} ${call[0]}`).toBe(false);
      for (const dataset of [LEAVE_FIGURES, BOOKED_FIGURES]) expect((await callTool(asKey(who), DATASET_CALL, dataset)).isError, `${who} ${dataset}`).toBe(false);
    }
    for (const call of OBJECT_CALLS) expect(await callTool(asKey('member'), call, LEAVE), call[0]).toEqual(withoutReason(call, LEAVE));
    for (const dataset of [LEAVE_FIGURES, BOOKED_FIGURES]) expect(await callTool(asKey('member'), DATASET_CALL, dataset), dataset).toEqual(withoutReason(DATASET_CALL, dataset));
  });

  it('a connection with no data scope is offered no record tool, so it is told nothing', async () => {
    for (const call of [...OBJECT_CALLS, DATASET_CALL]) {
      const { text } = await callTool(asAssistant('holderActionsOnly'), call, call === DATASET_CALL ? LEAVE_FIGURES : LEAVE);
      expect(text, call[0]).not.toContain(say('agent_private_object'));
    }
  });
});
