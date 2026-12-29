// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A door that hands out a lasting credential, or puts one back in force, asks
 * the store whether the session still holds.
 *
 * {@link DOORS} lists every such door of ours, on the stack `objectstack serve`
 * composes. For each one:
 *
 *  - a session that has ended in the store gets `401`, no credential, and
 *    leaves nothing behind that works;
 *  - a session that cannot be read gets `503` and the same;
 *  - control: a session that holds gets what the door hands out.
 *
 * The other half is `packages/core/src/security/credential-sources.pin.test.ts`:
 * every source file that makes a secret names its door here, or the reason it
 * needs none, so a new door cannot be left out without saying why.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CloudConnectionPlugin } from '@objectstack/cloud-connection';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const SYS = { context: { isSystem: true } } as const;
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const CLOUD = 'http://cloud.test';
const VIEW = {
  type: 'calendar', label: 'Schedule', columns: ['name'],
  calendar: { startDateField: 'starts_at', endDateField: 'ends_at', titleField: 'name' },
};
const APP = {
  manifest: { id: 'com.pin.lastingdoors', name: 'Lasting doors', version: '1.0.0', namespace: 'lcd' },
  objects: [{
    name: 'lcd_event', label: 'Event', sharingModel: 'public_read_write', publicSharing: { enabled: true },
    fields: {
      name: { type: 'text', label: 'Name' },
      starts_at: { type: 'datetime', label: 'Starts' },
      ends_at: { type: 'datetime', label: 'Ends' },
    },
    listViews: { schedule: VIEW },
    actions: [{
      name: 'lcd_restore_key', label: 'Restore', objectName: 'lcd_event', type: 'script', locations: ['list'],
      body: {
        language: 'js', capabilities: ['api.read', 'api.write'],
        source: "await ctx.api.object('sys_api_key').update({ id: ctx.input.keyId, revoked: false }); return { ok: true };",
      },
      params: [{ name: 'keyId', label: 'Key', type: 'text', required: true }],
    }, {
      name: 'lcd_restore_key_by_flow', label: 'Restore', objectName: 'lcd_event', type: 'flow', target: 'lcd_restore_key_user', locations: ['list'],
      params: [{ name: 'keyId', label: 'Key', type: 'text', required: true }],
    }, ...['asked', 'approved'].map((name) => ({
      name: `lcd_restore_key_${name}`, label: 'Restore', objectName: 'lcd_event', type: 'flow', target: `lcd_restore_key_${name}`, locations: ['record_header'],
      params: [{ name: 'keyId', label: 'Key', type: 'text', required: true }],
    }))],
  }],
  hooks: [{
    name: 'lcd_restore_key_hook', label: 'Restore', object: 'lcd_event', events: ['afterInsert'],
    body: {
      language: 'js', capabilities: ['api.read', 'api.write'],
      source: "const [, id] = String(ctx.input.name).split('restore:'); if (id) await ctx.api.object('sys_api_key').update({ id, revoked: false });",
    },
  }, {
    name: 'lcd_marks_seen', label: 'Marks seen', object: 'lcd_event', events: ['beforeInsert'],
    body: {
      language: 'js', capabilities: [],
      source: "if (ctx.input.name === 'marks') ctx.input.name = JSON.stringify([ctx.session.userId, Object.getOwnPropertySymbols(ctx.session).length, JSON.stringify(ctx.session).includes('sessionId')]);",
    },
  }],
  requires: ['automation', 'triggers', 'approvals'],
  flows: [...([['user', 'user'], ['system', 'system'], ['on_save', 'user']] as const).map(([name, runAs]) => ({
    name: `lcd_restore_key_${name}`, label: 'Restore', type: name === 'on_save' ? 'record_change' : 'screen', status: 'active', runAs,
    variables: name === 'on_save' ? [] : [{ name: 'keyId', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: name === 'on_save' ? { objectName: 'lcd_event', triggerType: 'record-after-create' } : {} },
      { id: 'restore', type: 'update_record', label: 'Restore', config: { objectName: 'sys_api_key', filter: { id: { dialect: 'cel', source: name === 'on_save' ? 'record.name' : 'keyId' } }, fields: { revoked: false } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'restore' }, { id: 'e2', source: 'restore', target: 'end' }],
  })), {
    name: 'lcd_restore_key_called', label: 'Restore', type: 'screen', status: 'active', runAs: 'user',
    variables: [{ name: 'keyId', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'lcd_restore_key_user', input: { keyId: { dialect: 'cel', source: 'keyId' } } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
  }, ...([
    ['asked', { id: 'pause', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'note', label: 'Note', type: 'text' }] } }, undefined],
    ['approved', { id: 'pause', type: 'approval', label: 'Approve', config: { approvers: [{ type: 'user', value: ADMIN.email }] } }, 'approve'],
  ] as const).map(([name, pause, label]) => ({
    name: `lcd_restore_key_${name}`, label: 'Restore', type: 'screen', status: 'active', runAs: 'system',
    variables: [{ name: 'keyId', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' }, pause,
      { id: 'restore', type: 'update_record', label: 'Restore', config: { objectName: 'sys_api_key', filter: { id: { dialect: 'cel', source: 'keyId' } }, fields: { revoked: false } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'pause' }, { id: 'e2', source: 'pause', target: 'restore', ...(label ? { label } : {}) },
      { id: 'e3', source: 'restore', target: 'end' }, ...(label ? [{ id: 'e4', source: 'pause', target: 'end', label: 'reject' }] : []),
    ],
  })), {
    name: 'lcd_restore_key_each', label: 'Restore', type: 'screen', status: 'active', runAs: 'system',
    variables: [{ name: 'items', type: 'list', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'each', type: 'map', label: 'Each', config: { collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'item', flowName: 'lcd_restore_key_item', itemObject: 'lcd_event', input: { key_id: { dialect: 'cel', source: 'item.key_id' } } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'each' }, { id: 'e2', source: 'each', target: 'end' }],
  }, {
    name: 'lcd_restore_key_item', label: 'Restore', type: 'autolaunched', status: 'active', runAs: 'system',
    variables: [{ name: 'key_id', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'restore', type: 'update_record', label: 'Restore', config: { objectName: 'sys_api_key', filter: { id: { dialect: 'cel', source: 'vars.key_id' } }, fields: { revoked: false } } },
      { id: 'pause', type: 'approval', label: 'Approve', config: { approvers: [{ type: 'user', value: ADMIN.email }] } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'restore' }, { id: 'e2', source: 'restore', target: 'pause' },
      { id: 'e3', source: 'pause', target: 'end', label: 'approve' }, { id: 'e4', source: 'pause', target: 'end', label: 'reject' },
    ],
  }],
};

let stack: VerifyStack;
let engine: any;
let dir: string;
let adminId: string;
let personId: string;
let agentId: string;
let recordId: string;
let stoppedKeyId: string;
let stoppedAgentId: string;
let organizationId: string;
let sequence = 0;
const bindCalls: string[] = [];

const slackPlugin = {
  name: 'test.slack-client', type: 'standard', version: '1.0.0',
  async init(ctx: any) {
    const answer = (body: Record<string, unknown>) => ({ ok: true, status: 200, body: { ok: true, ...body } });
    ctx.registerService('slack', {
      client: () => ({
        call: async (input: { method: string }) => (input.method === 'auth.test'
          ? answer({ team_id: 'T1', team: 'Acme', user_id: 'UBOT' })
          : answer({ user: { id: 'UADM', real_name: 'Admin' } })),
      }),
    });
  },
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lasting-doors-'));
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith(CLOUD)) return realFetch(input, init);
    if (url.endsWith('/cloud-connection/bind')) bindCalls.push(url);
    return Response.json(url.endsWith('/device/token')
      ? { access_token: 'operator' }
      : { success: true, data: { runtime_token: 'oscc_new', runtime_id: 'rt_1', connection: { runtime_id: 'rt_1' } } });
  });
  stack = await bootStack(APP, {
    admin: ADMIN,
    extraPlugins: [
      new AuthPlugin({
        secret: 'lasting-credential-doors-secret-000001', baseUrl: ORIGIN,
        trustedAppSchemes: ['com.example.lasting'], plugins: { admin: true, organization: true, scim: true },
      } as any),
      slackPlugin,
      new MessagingServicePlugin(),
      new CloudConnectionPlugin({
        controlPlaneUrl: CLOUD, credentialPath: join(dir, 'connection.json'), singleEnvironment: true, environmentId: 'env-1',
      } as any),
    ],
  });
  engine = await stack.kernel.getServiceAsync('objectql');
  const { headers, userId, activeOrganizationId } = await signIn();
  adminId = userId;
  organizationId = activeOrganizationId;
  personId = (await ok(call(headers, '/auth/admin/create-user', { email: 'person@lcd.example.com', name: 'Person', generatePassword: true }))).user.id;
  agentId = (await ok(call(headers, '/auth/service-account/register', { name: 'Agent' }))).userId;
  await engine.update('sys_user', { id: adminId, email_verified: true }, SYS);
  const event = await engine.insert('lcd_event', { name: 'Kick-off', starts_at: new Date(), ends_at: new Date() }, SYS);
  recordId = (Array.isArray(event) ? event[0] : event).id;
}, 300_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await stack?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
}, 60_000);

type Headers_ = Record<string, string>;

function call(headers: Headers_, path: string, body?: unknown, method = 'POST'): Promise<Response> {
  return stack.raw(`${API}${path}`, {
    method,
    headers: { ...headers, origin: ORIGIN, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function ok(answer: Promise<Response>): Promise<any> {
  const res = await answer;
  const body: any = await res.json();
  expect(res.status, JSON.stringify(body)).toBeLessThan(300);
  return body.data;
}

/** Sign in, and make one request as a client does, so the server has met the session. */
async function signIn() {
  const res = await call({}, '/auth/sign-in/email', ADMIN);
  expect(res.status, await res.clone().text()).toBe(200);
  const { token } = (await res.json()) as { token: string };
  const headers = { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  expect((await call(headers, '/auth/get-session', undefined, 'GET')).status).toBe(200);
  const [row] = await engine.find('sys_session', { where: { token }, limit: 1, ...SYS });
  return { headers, sessionId: row.id as string, userId: row.user_id as string, activeOrganizationId: row.active_organization_id as string };
}

const rows = async (object: string, where: Record<string, unknown>) => ((await engine.find(object, { where, ...SYS })) as any[]).length;
const passwordOf = async (userId: string) =>
  (await engine.getDriver('sys_account').find('sys_account', { where: { user_id: userId, provider_id: 'credential' } }))[0]?.password;

interface Door {
  /** What the request sends; a fresh one each time. */
  ask(headers: Headers_): Promise<Response>;
  /** What works now of the kind this door hands out: unchanged by a refusal, changed by a grant. */
  works(): Promise<unknown>;
  /** What an earlier grant left in the way of the next. */
  reset?(): Promise<unknown>;
  status?: number;
}

const end = (sessionId: string) => engine.getDriver('sys_session').update('sys_session', sessionId, {
  revoked_at: new Date(), expires_at: new Date(Date.now() - 1000),
});

const calendarLinks = () => engine.find('sys_calendar_feed', { where: { user_id: adminId }, fields: ['id', 'token_prefix'], ...SYS });
const dropCalendarLinks = () => engine.delete('sys_calendar_feed', { where: { user_id: adminId }, multi: true, ...SYS });
const slackLink = () => rows('sys_channel_user_link', { user_id: adminId, state: 'confirmed' });

const stopOwnKey = async () => {
  const { headers } = await signIn();
  stoppedKeyId = (await ok(call(headers, '/keys', { name: `o${++sequence}` }))).id;
  expect((await call(headers, `/data/sys_api_key/${stoppedKeyId}`, { revoked: true }, 'PATCH')).status).toBe(200);
};

const DOORS: Record<string, Door> = {
  'POST /keys': {
    ask: (h) => call(h, '/keys', { name: `k${++sequence}` }),
    works: () => rows('sys_api_key', { user_id: adminId, revoked: false }),
    status: 201,
  },
  'POST /auth/admin/set-user-password': {
    ask: (h) => call(h, '/auth/admin/set-user-password', { userId: personId, generatePassword: true }),
    works: () => passwordOf(personId),
  },
  'POST /auth/admin/create-user': {
    ask: (h) => call(h, '/auth/admin/create-user', { email: `c${++sequence}@lcd.example.com`, name: 'C', generatePassword: true }),
    works: () => rows('sys_user', {}),
  },
  'POST /auth/admin/import-users': {
    ask: (h) => call(h, '/auth/admin/import-users', {
      format: 'json', rows: [{ email: `i${++sequence}@lcd.example.com`, name: 'I' }], passwordPolicy: 'temporary',
    }),
    works: () => rows('sys_user', {}),
  },
  'POST /auth/admin/scim/mint-credential': {
    ask: (h) => call(h, '/auth/admin/scim/mint-credential', { connectionId: `scim-${++sequence}` }),
    works: () => rows('sys_scim_connection_credential', { active: true }),
  },
  'POST /auth/service-account/register': {
    ask: (h) => call(h, '/auth/service-account/register', { name: `A${++sequence}` }),
    works: () => rows('sys_user', {}),
    status: 201,
  },
  'POST /auth/service-account/create-key': {
    ask: (h) => call(h, '/auth/service-account/create-key', { userId: agentId, name: `a${++sequence}` }),
    works: () => rows('sys_api_key', { user_id: agentId, revoked: false }),
    status: 201,
  },
  'POST /auth/service-account/restore-key': {
    reset: async () => {
      const { headers } = await signIn();
      stoppedKeyId = (await ok(call(headers, '/auth/service-account/create-key', { userId: agentId, name: `r${++sequence}` }))).id;
      await ok(call(headers, '/auth/service-account/revoke-key', { keyId: stoppedKeyId }));
    },
    ask: (h) => call(h, '/auth/service-account/restore-key', { keyId: stoppedKeyId }),
    works: () => rows('sys_api_key', { id: stoppedKeyId, revoked: false }),
  },
  'POST /auth/service-account/resume': {
    reset: async () => {
      const { headers } = await signIn();
      stoppedAgentId = (await ok(call(headers, '/auth/service-account/register', { name: `S${++sequence}` }))).userId;
      await ok(call(headers, '/auth/service-account/suspend', { userId: stoppedAgentId }));
    },
    ask: (h) => call(h, '/auth/service-account/resume', { userId: stoppedAgentId }),
    works: () => rows('sys_user', { id: stoppedAgentId, banned: false }),
  },
  'PATCH /data/sys_api_key/:id': {
    reset: stopOwnKey,
    ask: (h) => call(h, `/data/sys_api_key/${stoppedKeyId}`, { revoked: false }, 'PATCH'),
    works: () => rows('sys_api_key', { id: stoppedKeyId, revoked: false }),
  },
  'POST /calendar-feeds': {
    reset: dropCalendarLinks,
    ask: (h) => call(h, '/calendar-feeds', { object: 'lcd_event', view: 'schedule' }),
    works: calendarLinks,
    status: 201,
  },
  'POST /calendar-feeds/:id/reset': {
    reset: async () => {
      await dropCalendarLinks();
      await ok(call((await signIn()).headers, '/calendar-feeds', { object: 'lcd_event', view: 'schedule' }));
    },
    ask: async (h) => call(h, `/calendar-feeds/${(await calendarLinks())[0].id}/reset`, {}),
    works: calendarLinks,
  },
  'POST /share-links': {
    ask: (h) => call(h, '/share-links', { object: 'lcd_event', recordId, permission: 'view', audience: 'link_only' }),
    works: () => rows('sys_share_link', { revoked_at: null }),
    status: 201,
  },
  'PUT /messaging/slack/account': {
    reset: () => engine.delete('sys_channel_account', { where: { organization_id: organizationId }, multi: true, ...SYS }),
    ask: (h) => call(h, '/messaging/slack/account', { token: 'xoxb-acme' }, 'PUT'),
    works: () => rows('sys_channel_account', { organization_id: organizationId }),
  },
  'POST /messaging/me/slack-link/confirm': {
    reset: async () => {
      const { headers } = await signIn();
      await ok(call(headers, '/messaging/slack/account', { token: 'xoxb-acme' }, 'PUT'));
      await engine.delete('sys_channel_user_link', { where: { user_id: adminId }, multi: true, ...SYS });
      await ok(call(headers, '/messaging/me/slack-link/proposal', {}));
    },
    ask: (h) => call(h, '/messaging/me/slack-link/confirm', {}),
    works: slackLink,
  },
  'POST /cloud-connection/bind/poll': {
    ask: (h) => call(h, '/cloud-connection/bind/poll', { device_code: 'dc_1' }),
    works: async () => bindCalls.length,
  },
};

describe.each(Object.entries(DOORS))('%s', (_name, door) => {
  it('a session that has ended in the store: 401, and nothing new works', async () => {
    await door.reset?.();
    const { headers, sessionId } = await signIn();
    const before = await door.works();
    await end(sessionId);
    const res = await door.ask(headers);
    const body: any = await res.json();
    expect(res.status, JSON.stringify(body.error)).toBe(401);
    expect(body.error.code ?? body.code).toBe('UNAUTHENTICATED');
    expect(body.data).toBeUndefined();
    expect(await door.works()).toEqual(before);
  }, 60_000);

  it('a session that cannot be read: 503, and nothing new works', async () => {
    await door.reset?.();
    const { headers } = await signIn();
    const before = await door.works();
    const driver = engine.getDriver('sys_session');
    const restore = (['find', 'findOne'] as const).map((method) => {
      const real = driver[method];
      return vi.spyOn(driver, method).mockImplementation((...args: unknown[]) => {
        if (args[0] === 'sys_session') throw new Error('store down');
        return real.apply(driver, args);
      });
    });
    let res: Response;
    try {
      res = await door.ask(headers);
    } finally {
      for (const spy of restore) spy.mockRestore();
    }
    const body: any = await res.json();
    expect(res.status, JSON.stringify(body.error)).toBe(503);
    expect(body.data).toBeUndefined();
    expect(await door.works()).toEqual(before);
  }, 60_000);

  it('control: a session that holds gets what the door hands out', async () => {
    await door.reset?.();
    const { headers } = await signIn();
    const before = await door.works();
    const res = await door.ask(headers);
    expect(res.status, await res.clone().text()).toBe(door.status ?? 200);
    expect(await door.works()).not.toEqual(before);
  }, 60_000);
});

it('control: a caller an API key admitted has no session to ask about, and still makes a share link', async () => {
  const { headers } = await signIn();
  const { key } = await ok(call(headers, '/keys', { name: 'share-link-caller' }));
  const res = await call({ 'x-api-key': key }, '/share-links', { object: 'lcd_event', recordId, permission: 'view', audience: 'link_only' });
  expect(res.status, await res.clone().text()).toBe(201);
});

/**
 * The doors behind a gate that reads the stored session: what follows the gate
 * asks again, right before or after its own write.
 */
describe.each([
  'POST /auth/admin/set-user-password', 'POST /auth/admin/create-user', 'POST /auth/admin/import-users',
  'POST /auth/admin/scim/mint-credential', 'POST /auth/service-account/register', 'POST /auth/service-account/create-key',
  'POST /auth/service-account/restore-key', 'POST /auth/service-account/resume',
])('%s, once its gate has let the caller in', (name) => {
  const door = DOORS[name]!;
  it.each([
    ['ends', 401, 'UNAUTHENTICATED', /^Your sign-in is no longer valid/, (sessionId: string) => end(sessionId)],
    ['can no longer be read', 503, 'SERVICE_UNAVAILABLE', /./, () => { throw new Error('store down'); }],
  ] as const)('a session that then %s: %i, and nothing new works', async (_label, status, code, message, then) => {
    await door.reset?.();
    const { headers, sessionId } = await signIn();
    const before = await door.works();
    // The gate asks first; what happens then happens before the second question.
    const api: any = await (await stack.kernel.getServiceAsync<any>('auth')).getApi();
    const real = api.getSession;
    let asked = 0;
    const spy = vi.spyOn(api, 'getSession').mockImplementation(async (...args: unknown[]) => {
      if (args[0] && (args[0] as any).query?.disableCookieCache && ++asked === 2) await then(sessionId);
      return real.apply(api, args);
    });
    let res: Response;
    try {
      res = await door.ask(headers);
    } finally {
      spy.mockRestore();
    }
    const body: any = await res.json();
    expect(asked).toBe(2);
    expect(res.status, JSON.stringify(body.error)).toBe(status);
    expect(body.error).toMatchObject({ code, message: expect.stringMatching(message) });
    expect(body.data).toBeUndefined();
    expect(await door.works()).toEqual(before);
  }, 60_000);
});

it('POST /auth/admin/import-users: a session that ends half way makes no further account', async () => {
  const { headers, sessionId } = await signIn();
  const accounts = engine.getDriver('sys_account');
  const real = accounts.create;
  const spy = vi.spyOn(accounts, 'create').mockImplementation(async (...args: unknown[]) => {
    const made = await real.apply(accounts, args);
    if (args[0] === 'sys_account') await end(sessionId);
    return made;
  });
  const emails = [1, 2, 3].map((n) => `half${n}@lcd.example.com`);
  let body: any;
  try {
    body = await ok(call(headers, '/auth/admin/import-users', {
      format: 'json', rows: emails.map((email) => ({ email, name: 'H' })), passwordPolicy: 'temporary',
    }));
  } finally {
    spy.mockRestore();
  }
  const made = await Promise.all(emails.map((email) => rows('sys_user', { email })));
  expect(made).toEqual([1, 0, 0]);
  expect(JSON.stringify(body)).toContain('UNAUTHENTICATED');
}, 60_000);

/** What a request sets off is asked like the request: an action's script body, a flow run as the user and elevated, an import. */
describe.each([
  ['an action', (h: Headers_) => call(h, '/actions/lcd_event/lcd_restore_key', { params: { keyId: stoppedKeyId } })],
  ['a flow that runs as the user', (h: Headers_) => call(h, '/automation/lcd_restore_key_user/trigger', { params: { keyId: stoppedKeyId } })],
  ['a flow that runs as the system', (h: Headers_) => call(h, '/automation/lcd_restore_key_system/trigger', { params: { keyId: stoppedKeyId } })],
  ['a flow that calls a flow', (h: Headers_) => call(h, '/automation/lcd_restore_key_called/trigger', { params: { keyId: stoppedKeyId } })],
  ['a hook body', (h: Headers_) => call(h, '/data/lcd_event', { name: `restore:${stoppedKeyId}`, starts_at: new Date(), ends_at: new Date() })],
  ['an action that starts a flow', (h: Headers_) => call(h, '/actions/lcd_event/lcd_restore_key_by_flow', { params: { keyId: stoppedKeyId } })],
  ['a flow a record\'s save starts', (h: Headers_) => call(h, '/data/lcd_event', { name: stoppedKeyId, starts_at: new Date(), ends_at: new Date() })],
  ['an import', (h: Headers_) => call(h, '/data/sys_api_key/import', {
    format: 'json', writeMode: 'update', matchFields: ['id'], rows: [{ id: stoppedKeyId, revoked: false }],
  })],
])('%s that restores an API key', (name, ask) => {
  const { works } = DOORS['PATCH /data/sys_api_key/:id']!;

  it('restores it while the session holds in the store, and not once it has ended', async () => {
    await stopOwnKey();
    const res = await ask((await signIn()).headers);
    expect(await works(), await res.clone().text()).toBe(1);

    await stopOwnKey();
    // Signed in last, so the server still admits the session once it has ended.
    const { headers, sessionId } = await signIn();
    await end(sessionId);
    const refused = await ask(headers);
    // A save that starts a flow is answered before and apart from what the flow does.
    if (name !== 'a flow a record\'s save starts') expect(await refused.text()).toContain('Your sign-in is no longer valid');
    expect(await works()).toBe(0);
  }, 60_000);
});

/** A person's answer to a paused run is a request of its own: the run goes on for that request, not for the one that started it. */
describe.each([
  ['a screen', 'asked', async (h: Headers_, runId: string) => call(h, `/automation/lcd_restore_key_asked/runs/${runId}/resume`, { inputs: { note: 'go on' } })],
  ['an approval', 'approved', async (h: Headers_, runId: string) => {
    const [request] = await engine.find('sys_approval_request', { where: { flow_run_id: runId, status: 'pending' }, ...SYS });
    return call(h, `/approvals/requests/${request.id}/approve`, {});
  }],
] as const)('a run paused at %s that restores an API key once it is answered', (_label, flow, answer) => {
  it.each([
    ['the session that started it has ended, the one that answers holds', 'starter', 1],
    ['the session that started it holds, the one that answers has ended', 'answerer', 0],
  ] as const)('%s', async (_case, ended, restored) => {
    await stopOwnKey();
    const starter = await signIn();
    const started = await ok(call(starter.headers, `/actions/lcd_event/lcd_restore_key_${flow}`, { recordId, params: { keyId: stoppedKeyId } }));
    const [run] = await engine.find('sys_automation_run', { where: { flow_name: `lcd_restore_key_${flow}`, status: 'paused' }, ...SYS });
    expect(run, JSON.stringify(started)).toBeDefined();
    expect(JSON.stringify(run), 'the paused run names no session').not.toContain(starter.sessionId);
    const answerer = await signIn();
    await end((ended === 'starter' ? starter : answerer).sessionId);
    const res = await answer(answerer.headers, run.id);
    const text = await res.text();
    if (restored === 0) expect(text).toContain('Your sign-in is no longer valid');
    expect(await DOORS['PATCH /data/sys_api_key/:id']!.works(), text).toBe(restored);
  }, 60_000);
});

it.each([['holds', 1], ['has ended', 0]] as const)('a delete whose session %s, of a record whose approval a batch waits for: the batch\'s next item restores the key %i time(s)', async (session, restored) => {
  await stopOwnKey();
  const starter = await signIn();
  const { id: liveKeyId } = await ok(call(starter.headers, '/keys', { name: `k${++sequence}` }));
  const items: Array<{ id: string; key_id: string }> = [];
  for (const key_id of [liveKeyId, stoppedKeyId]) {
    const made: any = await engine.insert('lcd_event', { name: 'Item', starts_at: new Date(), ends_at: new Date() }, SYS);
    items.push({ id: (Array.isArray(made) ? made[0] : made).id, key_id });
  }
  const started = await ok(call(starter.headers, '/automation/lcd_restore_key_each/trigger', { params: { items } }));
  expect(await rows('sys_approval_request', { record_id: items[0]!.id, status: 'pending' }), JSON.stringify(started)).toBe(1);
  const deleter = await signIn();
  if (session === 'has ended') await end(deleter.sessionId);

  const res = await call(deleter.headers, `/data/lcd_event/${items[0]!.id}`, undefined, 'DELETE');

  expect(res.status, await res.text()).toBe(200);
  expect(await rows('sys_approval_request', { record_id: items[0]!.id, status: 'cancelled' })).toBe(1);
  expect(await DOORS['PATCH /data/sys_api_key/:id']!.works()).toBe(restored);
  expect(await rows('sys_approval_request', { record_id: items[1]!.id, status: 'pending' })).toBe(restored);
}, 60_000);

it('a script body sees nothing of the session that admitted its caller', async () => {
  const { headers } = await signIn();
  const res = await call(headers, '/data/lcd_event', { name: 'marks', starts_at: new Date(), ends_at: new Date() });
  expect(res.status, await res.clone().text()).toBe(201);
  expect(((await res.json()) as any).record.name).toBe(JSON.stringify([adminId, 0, false]));
});

it('an API key is not restored by a write of several records: the object does not allow one', async () => {
  await stopOwnKey();
  const { headers } = await signIn();
  const data = { revoked: false };
  for (const [path, body] of [
    ['/batch', { operations: [{ object: 'sys_api_key', action: 'update', id: stoppedKeyId, data }] }],
    ['/data/sys_api_key/updateMany', { records: [{ id: stoppedKeyId, data }] }],
  ] as const) {
    expect((await call(headers, path, body)).status, path).toBe(405);
  }
  expect(await rows('sys_api_key', { id: stoppedKeyId, revoked: false })).toBe(0);
});

it('control: a caller an API key admitted has no session to ask about, and its action still restores a key', async () => {
  await stopOwnKey();
  const { key } = await ok(call((await signIn()).headers, '/keys', { name: 'restore-caller' }));
  const res = await call({ 'x-api-key': key }, '/actions/lcd_event/lcd_restore_key', { params: { keyId: stoppedKeyId } });
  expect(res.status, await res.clone().text()).toBe(200);
  expect(await rows('sys_api_key', { id: stoppedKeyId, revoked: false })).toBe(1);
});
