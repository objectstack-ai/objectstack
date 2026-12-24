// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Every HTTP and MCP door of approvals, paused runs and
 * notices judges its caller's memberships, whatever credential they present.
 *
 * The shared check (`admitsOrganizationRecord`, `@objectstack/core`) judges a
 * person whose context carries the membership set (`accessible_org_ids`). This
 * file pins that each door hands it such a context, so that "not judged" is
 * left to a context built in process:
 *
 *  - the doors are read off the two route ledgers, so a new approvals, inbox
 *    or run route is red here until it has a row;
 *  - the approvals and inbox doors are read at the service: every person
 *    context they hand over carries the set;
 *  - the run doors and the MCP tools take the context themselves, so they are
 *    read by their answers: served while the caller is a member, refused once
 *    the membership has ended.
 *
 * Each is asked with every credential the door admits: a session, an API key
 * bound to the organization, an API key bound to none, and at MCP an agent's
 * OAuth token. Two callers who are not that member come beside them: an
 * administrator's session impersonating the member, judged as the member, and
 * an AI service account's key, judged by the account's own membership. The rule
 * itself, by posture and by standing, is
 * `approval-organization-membership.dogfood.test.ts`.
 */

import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { REST_ROUTE_LEDGER } from '../../../rest/src/rest-route-ledger.js';
import { ROUTE_LEDGER } from '../../../runtime/src/route-ledger.js';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const MEMBER = { email: 'omd.member@example.com', password: 'Member!Pass123' };
const REDIRECT_URI = 'http://127.0.0.1:33419/callback';
const SCOPE = 'openid profile email offline_access data:read data:write actions:execute';
const SHEET = 'omd_sheet';
const SCREEN = 'omd_ask';

const sheet = ObjectSchema.create({
  name: SHEET, label: 'Sheet', pluralLabel: 'Sheets', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }) },
  actions: [{
    name: 'ask_sheet', label: 'Ask', type: 'flow', target: SCREEN, locations: ['record_page'],
    ai: { exposed: true, description: 'Ask one question about this sheet and wait for the answer to it.' },
  }],
} as never);
const approvalFlow = defineFlow({
  name: 'omd_sheet_flow', label: 'Sheet approval', description: 'One approval step for a new sheet.',
  type: 'autolaunched', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: SHEET, triggerType: 'record-after-create' } },
    { id: 'gate', type: 'approval', label: 'Gate', config: { behavior: 'first_response', lockRecord: false, approvers: [{ type: 'user', value: MEMBER.email }] } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'end', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'end', label: 'reject' },
  ],
} as never);
const screenFlow = defineFlow({
  name: SCREEN, label: 'Ask', description: 'One screen, then the end.', type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'end' }],
} as never);
const app = defineStack({
  manifest: { id: 'com.dogfood.omd', namespace: 'omd', version: '0.0.0', type: 'app', name: 'Membership doors', description: 'One approval flow and one screen flow.' },
  requires: ['automation', 'triggers'],
  objects: [sheet], flows: [approvalFlow, screenFlow],
} as never);
const everyone = PermissionSetSchema.parse({
  name: 'omd_everyone', label: 'Everyone',
  objects: {
    [SHEET]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    sys_approval_request: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    // The grant the run reads ask first; who holds it is still judged by their memberships.
    sys_automation_run: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
});

/** What a row's door is asked with, once the request and the sheet record exist. */
interface Held { request: string; record: string }
type Ask = (held: Held) => readonly [path: string, body?: Row];
const verb = (name: string, body: Row = {}): Ask => ({ request }) => [`/approvals/requests/${request}/${name}`, { comment: name, ...body }];

/**
 * The doors that hand the approvals service a person, by ledger row. A decision
 * comes last: the request is pending for every door above it, and what a verb
 * answers is not read here, only whom it was asked for.
 */
const APPROVALS_DOORS: Record<string, Ask> = {
  'GET /api/v1/approvals/requests': () => ['/approvals/requests'],
  'GET /api/v1/approvals/requests/:id': ({ request }) => [`/approvals/requests/${request}`],
  'GET /api/v1/approvals/requests/:id/actions': ({ request }) => [`/approvals/requests/${request}/actions`],
  'GET /api/v1/approvals/records/:object/:recordId/lock': ({ record }) => [`/approvals/records/${SHEET}/${record}/lock`],
  'POST /api/v1/approvals/records/:object/locks': ({ record }) => [`/approvals/records/${SHEET}/locks`, { recordIds: [record] }],
  'POST /api/v1/data/:object/:id/page': ({ record }) => [`/data/${SHEET}/${record}/page`, { approvals: true }],
  'POST /api/v1/approvals/requests/:id/comment': verb('comment'),
  'POST /api/v1/approvals/requests/:id/request-info': verb('request-info'),
  'POST /api/v1/approvals/requests/:id/remind': verb('remind'),
  'POST /api/v1/approvals/requests/:id/reassign': verb('reassign', { to: MEMBER.email }),
  'POST /api/v1/approvals/requests/:id/resubmit': verb('resubmit'),
  'POST /api/v1/approvals/requests/:id/revise': verb('revise'),
  'POST /api/v1/approvals/requests/:id/recall': verb('recall'),
  'POST /api/v1/approvals/requests/:id/reject': verb('reject'),
  'POST /api/v1/approvals/requests/:id/approve': verb('approve'),
};
/** The inbox door that serves notices. */
const INBOX_DOORS = ['GET /notifications'];
/** Not asked here: a person's own receipts and devices, which serve no notice (`flow-start-membership.dogfood.test.ts` holds marking read). */
const OWN_ROWS_DOORS = /^\S+ \/notifications\/(read|read\/all|devices|devices\/:deviceId)$/;
/** The run doors a starter continues a run through. */
const RUN_DOORS: Record<string, (run: string) => string> = {
  'GET /automation/:name/runs/:runId/screen': (run) => `/automation/${SCREEN}/runs/${run}/screen`,
  'GET /automation/:ns/:name/runs/:runId/screen': (run) => `/automation/omd/${SCREEN}/runs/${run}/screen`,
  'POST /automation/:name/runs/:runId/resume': (run) => `/automation/${SCREEN}/runs/${run}/resume`,
  'POST /automation/:ns/:name/runs/:runId/resume': (run) => `/automation/omd/${SCREEN}/runs/${run}/resume`,
};

/** The doors that serve a flow's runs, asked for the run list or for one run. */
const RUN_READ_DOORS: Record<string, (run: string) => string> = {
  'GET /automation/:name/runs': () => `/automation/${SCREEN}/runs`,
  'GET /automation/:ns/:name/runs': () => `/automation/omd/${SCREEN}/runs`,
  'GET /automation/:name/runs/:runId': (run) => `/automation/${SCREEN}/runs/${run}`,
  'GET /automation/:ns/:name/runs/:runId': (run) => `/automation/omd/${SCREEN}/runs/${run}`,
};
/** The doors that end or repair a run: the platform operator's alone, member or not. */
const RUN_OPERATOR_DOORS: Record<string, (run: string) => string> = {
  'POST /automation/:name/runs/:runId/cancel': (run) => `/automation/${SCREEN}/runs/${run}/cancel`,
  'POST /automation/:ns/:name/runs/:runId/cancel': (run) => `/automation/omd/${SCREEN}/runs/${run}/cancel`,
  'POST /automation/:name/runs/:runId/restore-suspension': (run) => `/automation/${SCREEN}/runs/${run}/restore-suspension`,
  'POST /automation/:ns/:name/runs/:runId/restore-suspension': (run) => `/automation/omd/${SCREEN}/runs/${run}/restore-suspension`,
};

/** A caller: the headers of one credential of the one member. */
type Credential = 'session' | 'impersonated session' | 'key of the organization' | 'key of no organization' | 'agent' | 'service account';
const HTTP_CREDENTIALS = ['session', 'impersonated session', 'key of the organization', 'key of no organization'] as const;

describe('every HTTP and MCP door of approvals, runs and notices judges its caller\'s memberships', () => {
  let stack: VerifyStack;
  let ql: any;
  let priorOidc: string | undefined;
  let priorScim: string | undefined;
  let userId = '';
  let organizationId = '';
  let held: Held;
  /** Whose contexts are recorded: the member's, and the service account's once it exists. */
  const people = new Set<string>();
  const headers = {} as Record<Credential, Record<string, string>>;
  /** Every person context handed to the approvals service, and every inbox read, since the last {@link clear}. */
  const handed: Array<{ method: string; context: Row }> = [];
  const inboxReads: Row[] = [];
  const clear = () => { handed.length = 0; inboxReads.length = 0; };

  const http = async (as: Credential, method: string, path: string, body?: unknown) => {
    const res = await stack.api(path, {
      method, headers: { 'content-type': 'application/json', ...headers[as] },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json, text };
  };
  const tool = async (as: Credential, name: string, args: Row) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers[as] },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const text = await res.text();
    const rpc: any = JSON.parse(text);
    let body: any;
    try { body = JSON.parse(String(rpc.result?.content?.[0]?.text)); } catch { body = undefined; }
    return { status: res.status, served: res.status === 200 && !rpc.error && rpc.result?.isError !== true, body, text };
  };
  const signIn = async () => stack.signIn(MEMBER.email, MEMBER.password);
  /** The administrator's session on the member, signed in for it: starting one ends the administrator's own. */
  const impersonate = async () => {
    const started = await stack.apiAs(await stack.signIn(), 'POST', '/auth/admin/impersonate-user', { userId });
    const text = await started.text();
    expect(started.status, text).toBe(200);
    return String(JSON.parse(text).session.token);
  };
  const mintKey = async (token: string) => {
    const res = await stack.apiAs(token, 'POST', '/keys', { name: `omd-${randomBytes(3).toString('hex')}` });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    return JSON.parse(text).data as Row;
  };
  /** A real OAuth access token for the member's agent: register, authorize with PKCE, consent, exchange. */
  const mintAgentToken = async (): Promise<string> => {
    const resource = ((await stack.kernel.getServiceAsync('auth')) as any).getMcpResourceUrl();
    const post = (path: string, body: Row, more: Record<string, string> = {}) =>
      stack.api(path, { method: 'POST', headers: { 'content-type': 'application/json', ...more }, body: JSON.stringify(body) });
    const client: any = await (await post('/auth/oauth2/register', {
      client_name: 'omd agent', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope: SCOPE,
    })).json();
    const signedIn = await post('/auth/sign-in/email', MEMBER);
    const cookie = ((signedIn.headers as any).getSetCookie() as string[]).map((c) => c.split(';')[0]).join('; ');
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      client_id: client.client_id, redirect_uri: REDIRECT_URI, response_type: 'code', scope: SCOPE, state: 'st',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource,
    });
    const asked = await stack.api(`/auth/oauth2/authorize?${query}`, { headers: { cookie }, redirect: 'manual' });
    const location = asked.headers.get('location') ?? '';
    let code = new URL(location, 'http://localhost:3000').searchParams.get('code');
    if (!code) {
      const consent: any = await (await post('/auth/oauth2/consent',
        { accept: true, oauth_query: location.slice(location.indexOf('?')) }, { cookie, origin: 'http://localhost:3000' })).json();
      code = new URL(consent.redirect_uri ?? consent.url).searchParams.get('code');
    }
    const exchanged = await stack.api('/auth/oauth2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT_URI, client_id: client.client_id, code_verifier: verifier, resource,
      }).toString(),
    });
    const token: any = await exchanged.json();
    expect(exchanged.status, JSON.stringify(token)).toBe(200);
    return token.access_token;
  };
  const openRequest = async (name: string): Promise<Held> => {
    const created = await http('session', 'POST', `/data/${SHEET}`, { name });
    expect(created.status, created.text).toBe(201);
    const record = String(created.body.id ?? created.body.record?.id ?? created.body.data?.id);
    for (let i = 0; i < 100; i++) {
      const [row] = await ql.find('sys_approval_request', { where: { object_name: SHEET, record_id: record }, ...SYS });
      if (row) return { request: String(row.id), record };
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`no request opened for ${name}`);
  };
  /** A run of the screen flow parked on its screen, started by the member with `as`. */
  const startRun = async (as: Credential): Promise<string> => {
    const started = await tool(as, 'run_action', { actionName: 'ask_sheet', objectName: SHEET, recordId: held.record });
    expect(started.served, started.text).toBe(true);
    const run = String(started.body?.result?.runId ?? '');
    expect(run, started.text).not.toBe('');
    return run;
  };
  const waitingOverMcp = async (as: Credential): Promise<number> => {
    const answer = await tool(as, 'query_records', { objectName: 'sys_approval_request', where: { status: 'pending' } });
    return answer.served ? (answer.body?.records ?? []).length : 0;
  };

  beforeAll(async () => {
    priorOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    // Impersonation is the auth service's admin plugin, which this turns on.
    priorScim = process.env.OS_SCIM_ENABLED;
    process.env.OS_SCIM_ENABLED = 'true';
    stack = await bootStack(app as never, {
      automation: true,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, everyone], fallbackPermissionSet: everyone.name }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), new MCPServerPlugin()],
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    await stack.signUp(MEMBER.email, MEMBER.password, 'Member');
    userId = String((await ql.findOne('sys_user', { where: { email: MEMBER.email }, ...SYS })).id);
    people.add(userId);
    organizationId = String((await ql.find('sys_organization', { where: { slug: 'default' }, ...SYS }))[0].id);
    for (let i = 0; i < 60 && !(await ql.findOne('sys_member', { where: { user_id: userId }, ...SYS })); i++) {
      await new Promise((r) => setTimeout(r, 250));
    }

    // One credential of each kind, the key of no organization minted with none active.
    const bound = await mintKey(await signIn());
    const free = await signIn();
    expect((await stack.apiAs(free, 'POST', '/auth/organization/set-active', { organizationId: null })).status).toBe(200);
    const unbound = await mintKey(free);
    expect([bound.active_organization_id ?? null, unbound.active_organization_id ?? null]).toEqual([organizationId, null]);
    headers.session = { authorization: `Bearer ${await signIn()}` };
    headers['impersonated session'] = { authorization: `Bearer ${await impersonate()}` };
    headers['key of the organization'] = { 'x-api-key': String(bound.key) };
    headers['key of no organization'] = { 'x-api-key': String(unbound.key) };
    headers.agent = { authorization: `Bearer ${await mintAgentToken()}` };

    // What the doors hand over, read at the two services.
    const approvals: any = await stack.kernel.getServiceAsync('approvals');
    for (let proto = Object.getPrototypeOf(approvals); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === 'constructor' || Object.hasOwn(approvals, method)) continue;
        if (typeof Object.getOwnPropertyDescriptor(proto, method)?.value !== 'function') continue;
        const original = approvals[method];
        approvals[method] = function record(...args: any[]) {
          for (const arg of args) {
            if (arg && typeof arg === 'object' && people.has(arg.userId) && Array.isArray(arg.permissions)) handed.push({ method, context: arg });
          }
          return original.apply(this, args);
        };
      }
    }
    const notification: any = await stack.kernel.getServiceAsync('notification');
    const listInbox = notification.listInbox;
    notification.listInbox = function record(recipient: string, options: Row) {
      inboxReads.push({ recipient, ...options });
      return listInbox.call(this, recipient, options);
    };
    held = await openRequest('the first sheet');
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED;
    else process.env.OS_OIDC_PROVIDER_ENABLED = priorOidc;
    if (priorScim === undefined) delete process.env.OS_SCIM_ENABLED;
    else process.env.OS_SCIM_ENABLED = priorScim;
  });

  it('the rows below are the ledgers\' own: every approvals and inbox route, and every route of a run', () => {
    const rest = REST_ROUTE_LEDGER.filter((row) => row.family === 'approvals' || row.route.endsWith('/:object/:id/page')).map((row) => row.route);
    expect(Object.keys(APPROVALS_DOORS).sort()).toEqual([...rest].sort());
    // A row the ledger records as unserved (`server-only`) answers no caller.
    const inbox = ROUTE_LEDGER.filter((row) => row.domain === '/notifications' && row.disposition === 'sdk' && !OWN_ROWS_DOORS.test(row.route));
    expect(inbox.map((row) => row.route)).toEqual(INBOX_DOORS);
    // Every route that names runs, in either ledger, is one of the three kinds.
    const runs = [...ROUTE_LEDGER, ...REST_ROUTE_LEDGER].map((row) => row.route).filter((route) => /\/automation\/.*\/runs(\/|$)/.test(route));
    expect(Object.keys({ ...RUN_DOORS, ...RUN_READ_DOORS, ...RUN_OPERATOR_DOORS }).sort()).toEqual(runs.sort());
  });

  /** Every approvals and inbox door, asked with `as`: `person` is who they hand over, with the one membership. */
  const eachDoorHandsOver = async (as: Credential, person: string) => {
    for (const [route, ask] of Object.entries(APPROVALS_DOORS)) {
      clear();
      const [path, body] = ask(held);
      const answer = await http(as, route.split(' ')[0], path, body);
      expect(answer.status, `${route}: ${answer.text}`).not.toBe(401);
      expect(handed.length, `${route} asked the approvals service for the person: ${answer.status} ${answer.text}`).toBeGreaterThan(0);
      for (const { method, context } of handed) {
        expect([context.userId, context.accessible_org_ids], `${route} at ${method}`).toEqual([person, [organizationId]]);
      }
    }
    clear();
    expect((await http(as, 'GET', '/notifications')).status).toBe(200);
    expect(inboxReads).toHaveLength(1);
    expect(inboxReads[0]).toMatchObject({ recipient: person, organizations: [organizationId] });
    held = await openRequest(`after the ${as}`);
  };
  it.each(HTTP_CREDENTIALS)('approvals and inbox doors, with the %s: every person context carries the membership set', async (as) => {
    await eachDoorHandsOver(as, userId);
  });

  it('an AI service account is judged by its own membership: served while it holds one, and not by its owner\'s once it has ended', async () => {
    const adminToken = await stack.signIn();
    const asAdmin = async (path: string, body: Row) => {
      const res = await stack.apiAs(adminToken, 'POST', path, body);
      const text = await res.text();
      expect(res.status, `${path}: ${text}`).toBe(201);
      return JSON.parse(text).data as Row;
    };
    const account = String((await asAdmin('/auth/service-account/register', { name: 'omd bot', ownerId: userId })).userId);
    people.add(account);
    headers['service account'] = { 'x-api-key': String((await asAdmin('/auth/service-account/create-key', { userId: account, name: 'omd' })).key) };
    await eachDoorHandsOver('service account', account);

    // Its own membership ends; the member who owns it stays one.
    await ql.delete('sys_member', { where: { user_id: account, organization_id: organizationId }, multi: true, ...SYS });
    for (const path of [`/approvals/requests/${held.request}`, '/approvals/requests', '/notifications']) {
      clear();
      const refused = await http('service account', 'GET', path);
      expect([401, 403], `${path}: ${refused.text}`).toContain(refused.status);
      expect([handed.length, inboxReads.length], path).toEqual([0, 0]);
      expect((await http('session', 'GET', path)).status, path).toBe(200);
    }
  });

  /** What a run read door serves `as` of `run`: its id where the answer carries it. */
  const servedRun = async (as: Credential, route: string, run: string): Promise<{ status: number; id: string | null; text: string }> => {
    const answer = await http(as, 'GET', RUN_READ_DOORS[route](run));
    const data = answer.body?.data;
    const own = Array.isArray(data?.runs) ? data.runs.find((row: Row) => row.id === run) : data;
    return { status: answer.status, id: own?.id ?? null, text: answer.text };
  };

  it('run doors and MCP tools, with every credential: served to a member, refused once the membership has ended', async () => {
    const credentials: Credential[] = [...HTTP_CREDENTIALS, 'agent'];
    const runs = {} as Record<Credential, string>;
    for (const as of credentials) {
      expect(await waitingOverMcp(as), `${as}: requests over MCP`).toBeGreaterThan(0);
      // Each credential continues a run it started, at every run door.
      if (as === 'agent') {
        expect((await tool(as, 'resume_run', { runId: await startRun(as), values: { comment: 'go' } })).served, as).toBe(true);
      } else {
        for (const [route, path] of Object.entries(RUN_DOORS)) {
          const answer = await http(as, route.split(' ')[0], path(await startRun(as)), { inputs: { comment: 'go' } });
          expect(answer.status, `${as} ${route}: ${answer.text}`).toBe(200);
        }
        expect((await tool(as, 'resume_run', { runId: await startRun(as), values: { comment: 'go' } })).served, as).toBe(true);
      }
      runs[as] = await startRun(as);
      if (as === 'agent') continue;
      for (const route of Object.keys(RUN_READ_DOORS)) {
        const { status, id, text } = await servedRun(as, route, runs[as]);
        expect([status, id], `${as} ${route}: ${text}`).toEqual([200, runs[as]]);
      }
      for (const [route, path] of Object.entries(RUN_OPERATOR_DOORS)) {
        const answer = await http(as, 'POST', path(runs[as]));
        expect([answer.status, answer.body?.error?.code], `${as} ${route}: ${answer.text}`).toEqual([403, 'PERMISSION_DENIED']);
      }
    }

    // They join another organization, so their person and the key of no
    // organization stay valid credentials, and then leave this one.
    const elsewhere = await ql.insert('sys_organization', { name: 'Elsewhere', slug: 'omd-elsewhere' }, SYS);
    await ql.insert('sys_member', { user_id: userId, organization_id: String(elsewhere.id), role: 'member' }, SYS);
    await ql.delete('sys_member', { where: { user_id: userId, organization_id: organizationId }, multi: true, ...SYS });

    // The membership's end ends the agent's connection made in it, so the person
    // comes back: they sign in, and consent to their agent, again.
    headers.session = { authorization: `Bearer ${await signIn()}` };
    headers['impersonated session'] = { authorization: `Bearer ${await impersonate()}` };
    headers.agent = { authorization: `Bearer ${await mintAgentToken()}` };
    const automation: any = await stack.kernel.getServiceAsync('automation');
    for (const as of credentials) {
      expect(await waitingOverMcp(as), `${as}: requests over MCP`).toBe(0);
      if (as !== 'agent') {
        for (const [route, path] of Object.entries(RUN_DOORS)) {
          const answer = await http(as, route.split(' ')[0], path(runs[as]), { inputs: { comment: 'go' } });
          // The key of the organization ended with the membership; every other
          // credential is judged by it, and answered as for an unknown id.
          const refused = as === 'key of the organization' ? [403, 'API_KEY_REVOKED']
            : [404, route.endsWith('/screen') ? 'RESOURCE_NOT_FOUND' : 'RUN_NOT_FOUND'];
          expect([answer.status, answer.body?.error?.code], `${as} ${route}: ${answer.text}`).toEqual(refused);
          const unknown = await http(as, route.split(' ')[0], path('run_unknown'), { inputs: { comment: 'go' } });
          expect(answer.text.split(runs[as]).join('ID'), `${as} ${route}`).toBe(unknown.text.split('run_unknown').join('ID'));
        }
        for (const route of Object.keys(RUN_READ_DOORS)) {
          const { status, id, text } = await servedRun(as, route, runs[as]);
          expect(id, `${as} ${route}: ${text}`).toBeNull();
          if (as === 'key of the organization') { expect(status, route).toBe(403); continue; }
          // The list is served and holds none of the organization's; a run is not found, as an unknown id.
          expect(status, `${as} ${route}: ${text}`).toBe(route.endsWith('/runs') ? 200 : 404);
          const unknown = await servedRun(as, route, 'run_unknown');
          expect(text, `${as} ${route}`).toBe(unknown.text);
        }
      }
      const resumed = await tool(as, 'resume_run', { runId: runs[as], values: { comment: 'go' } });
      expect(resumed.served, `${as}: ${resumed.text}`).toBe(false);
      expect((await automation.getRun(runs[as]))?.status, `${as}: the run is still parked`).toBe('paused');
    }
  });
});
