// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who starts a flow by name is a member of an organization (maintainer ruling,
 * 2026-12-23), and who gets an organization's notices is a member of it
 * ([ADR-0093 D8.1, as amended]): over HTTP and MCP,
 * each person with their own session, under `single` and `isolated`.
 *
 *  - every door that starts a flow by name (the trigger routes, the action door
 *    by REST and by MCP, a declared endpoint) refuses a person who is a member
 *    of no organization, with one answer for a flow that exists, one that does
 *    not, one that is switched off and one two packages hold, and no run;
 *  - a member of another organization, a current member, an external member and
 *    a platform administrator start it as before;
 *  - an endpoint that needs no sign-in serves such a person as the guest it
 *    serves signed out;
 *  - a paused run that names no organization is not theirs to continue;
 *  - the data door serves nobody the inbox rows of an organization they are not
 *    in, and a queued notice is not sent to them.
 *
 * The doors one by one, with every name at each: the runtime unit file
 * `flow-start-membership.test.ts`.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { MetadataPlugin } from '@objectstack/metadata';
import { AppPlugin } from '@objectstack/runtime';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const PASSWORD = 'Member!Pass123';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const ITEM = 'fsm_item';
const LANDED = 'fsm_landed';
const FLOWS = { live: 'fsm_live', 'switched off': 'fsm_off', 'held by two packages': 'fsm_shared' } as const;
const UNKNOWN = 'fsm_nowhere';
const ASK = 'fsm_ask';
const READS = 'fsm_reads';
/** The flow behind the door that needs no sign-in: it runs as its caller, as publish requires there. */
const OPEN = 'fsm_open';
const mail = (who: string) => `fsm.${who}@example.com`;

const PEOPLE = ['none', 'never', 'other', 'member', 'partner'] as const;
type Who = (typeof PEOPLE)[number] | 'admin';
const OUTSIDE = { none: 'a person removed from every organization', never: 'a person who never had one' } as const;
const STARTERS = {
  other: 'a member of another organization only', member: 'a current member', partner: 'an external member',
  admin: 'a platform administrator who is a member of none',
} as const;

/** start → one record named by the caller → end. A screen flow: a person may start it, elevated or not. */
const landing = (name: string, status = 'active') => ({
  name, label: name, description: 'Lands one record.', type: 'screen', status, runAs: 'system',
  variables: [{ name: 'mark', type: 'text', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'land', type: 'create_record', label: 'Land', config: { objectName: LANDED, fields: { name: { dialect: 'cel', source: 'mark' } } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'land' }, { id: 'e2', source: 'land', target: 'end' }],
});
const askFlow = {
  name: ASK, label: 'Ask', description: 'One screen.', type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'end' }],
};
/** Behind the door that needs no sign-in: a guest's run has no user, so it holds no data step. */
const openFlow = {
  name: OPEN, label: 'Open', description: 'Starts and ends.', type: 'screen', status: 'active', runAs: 'user',
  variables: [{ name: 'mark', type: 'text', isInput: true }],
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};
/** Loads the row its start input names: the start asks whether the caller may read it. */
const readsFlow = {
  name: READS, label: 'Reads', description: 'Loads one record.', type: 'screen', status: 'active', runAs: 'user',
  variables: [{ name: 'itemId', type: 'text', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'get', type: 'get_record', label: 'Get', config: { objectName: ITEM, filter: { id: { dialect: 'cel', source: 'itemId' } }, outputVariable: 'found' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'get' }, { id: 'e2', source: 'get', target: 'end' }],
};
const slug = (flow: string) => flow.replace('fsm_', '');
const object = (name: string, actions: Row[] = []) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }) }, ...(actions.length ? { actions } : {}),
} as never);
const endpoint = (target: string, authRequired: boolean) => ({
  name: `fsm_${authRequired ? 'in' : 'out'}_${slug(target)}`, path: `/api/v1/apps/fsm/${authRequired ? 'in' : 'out'}/${slug(target)}`,
  method: 'POST', summary: target, description: `Starts ${target}.`, type: 'flow', target, authRequired,
  ...(authRequired ? {} : { rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 1_000 } }),
});
const app = defineStack({
  manifest: { id: 'com.dogfood.fsm', namespace: 'fsm', version: '0.0.0', type: 'app', name: 'Flow start membership', description: 'Flows and the doors that start them.' },
  requires: ['automation'],
  objects: [
    object(ITEM, Object.values(FLOWS).map((target) => ({
      name: `run_${slug(target)}`, label: 'Run', type: 'flow', target, locations: ['record_page'],
      ai: { exposed: true, description: 'Start the flow that lands one record for this item.' },
    }))),
    object(LANDED),
  ],
  flows: [landing(FLOWS.live), landing(FLOWS['switched off'], 'obsolete'), landing(FLOWS['held by two packages']), openFlow, askFlow, readsFlow],
  apis: [...Object.values(FLOWS).map((target) => endpoint(target, true)), endpoint(OPEN, false), endpoint(READS, false)],
} as never);
/** A second package holding one of the names. */
const second = defineStack({
  manifest: { id: 'com.dogfood.fsm.second', namespace: 'fsmb', version: '0.0.0', type: 'app', name: 'Second holder', description: 'Holds one flow name twice.' },
  flows: [landing(FLOWS['held by two packages'])],
} as never);
const everyone = PermissionSetSchema.parse({
  name: 'fsm_everyone', label: 'Everyone',
  objects: Object.fromEntries([ITEM, LANDED].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }])),
});

describe.each(['single', 'isolated'] as const)('who starts a flow or gets its notices is a member of its organization, posture `%s`', (posture) => {
  let stack: VerifyStack;
  let ql: any;
  let automation: any;
  let dir: string;
  let organizationId = '';
  let elsewhere = '';
  let item = '';
  /** The item each person may read: an external member reads their own alone, under a grant of their own. */
  const itemOf: Partial<Record<Who, string>> = {};
  const policy = process.env.OS_AUTH_MEMBERSHIP_POLICY;
  const ids = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;
  /** Every context the automation service was asked to run a flow with. */
  const handed: Array<{ name: string; context: Row }> = [];

  const find = async (name: string, where: Row = {}): Promise<Row[]> => ql.find(name, { where, limit: 500, ...SYS });
  const counts = async () => ({ runs: (await find('sys_automation_run')).length, landed: (await find(LANDED)).length, handed: handed.length });
  async function http(token: string | undefined, method: string, path: string, body?: unknown) {
    const res = await stack.api(path, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json, text, code: json?.error?.code ?? json?.code, message: json?.error?.message };
  }
  async function runAction(token: string, flow: string, mark: string) {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'run_action', arguments: { actionName: `run_${slug(flow)}`, objectName: ITEM, recordId: item, params: { mark } },
      } }),
    });
    const text = await res.text();
    const rpc: any = JSON.parse(text);
    return { served: res.status === 200 && !rpc.error && rpc.result?.isError !== true, text };
  }
  /** Every HTTP door that starts `flow` by name. */
  const doors = (flow: string, known: boolean, recordId = item): Array<[string, (mark: string) => readonly [string, Row]]> => [
    ['the trigger route', (mark) => [`/automation/${flow}/trigger`, { params: { mark } }]],
    ['the legacy trigger route', (mark) => [`/automation/trigger/${flow}`, { params: { mark } }]],
    ['the trigger route by namespace', (mark) => [`/automation/fsm/${flow}/trigger`, { params: { mark } }]],
    ...(known ? [
      ['the action door', (mark: string) => [`/actions/${ITEM}/run_${slug(flow)}`, { recordId, params: { mark } }] as const],
      ['an endpoint that needs a sign-in', (mark: string) => [`/apps/fsm/in/${slug(flow)}`, { params: { mark } }] as const],
    ] as Array<[string, (mark: string) => readonly [string, Row]]> : []),
  ];

  beforeAll(async () => {
    process.env.OS_AUTH_MEMBERSHIP_POLICY = 'invite-only';
    dir = mkdtempSync(join(tmpdir(), 'fsm-'));
    const artifact = join(dir, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify(app));
    stack = await bootStack(app as never, {
      automation: true,
      ...(posture === 'single' ? {} : { multiTenant: 'posture-only' }),
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, everyone], fallbackPermissionSet: everyone.name }),
      extraPlugins: [
        new AppPlugin(second as never), new MCPServerPlugin(),
        new MetadataPlugin({ rootDir: dir, watch: false, artifactWatch: false, registerSystemObjects: false, artifactSource: { mode: 'local-file', path: artifact } }),
      ],
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    automation = await stack.kernel.getServiceAsync('automation');
    await stack.signIn();
    ids.admin = String((await find('sys_user', { email: ADMIN.email }))[0].id);
    organizationId = posture === 'single'
      ? String((await find('sys_organization', { slug: 'default' }))[0].id)
      : String((await ql.insert('sys_organization', { name: 'Fsm', slug: 'fsm' }, SYS)).id);
    elsewhere = String((await ql.insert('sys_organization', { name: 'Elsewhere', slug: 'fsm-elsewhere' }, SYS)).id);
    for (const who of PEOPLE) {
      await stack.signUp(mail(who), PASSWORD, who);
      ids[who] = String((await find('sys_user', { email: mail(who) }))[0].id);
      expect(await find('sys_member', { user_id: ids[who] }), `${who} signed up into no organization`).toEqual([]);
      if (who === 'never') continue;
      await ql.insert('sys_member', {
        user_id: ids[who], organization_id: who === 'other' ? elsewhere : organizationId, role: who === 'partner' ? 'external' : 'member',
      }, SYS);
    }
    // What the guest may do here: the sets the `guest` position declares.
    ql.registry.registerItem('position', { name: 'guest', label: 'Guest', permissionSets: [everyone.name] }, 'name');
    item = String((await ql.insert(ITEM, { name: 'An item', organization_id: organizationId }, SYS)).id);
    itemOf.other = String((await ql.insert(ITEM, { name: 'Elsewhere', organization_id: elsewhere }, SYS)).id);
    itemOf.partner = String((await ql.insert(ITEM, { name: 'Theirs', organization_id: organizationId, owner_id: ids.partner }, SYS)).id);
    await ql.insert('sys_user_permission_set', { user_id: ids.partner, permission_set: everyone.name, organization_id: organizationId }, SYS);
    // What reached each of them of the organization, and of the one `other` is in.
    for (const who of ['none', 'other', 'member'] as const) {
      for (const [org, key] of [[elsewhere, 'elsewhere'], [organizationId, 'org']] as const) {
        const row = { user_id: ids[who], notification_id: `n_${who}_${key}`, organization_id: org };
        await ql.insert('sys_inbox_message', { id: `msg_${who}_${key}`, title: key, ...row }, SYS);
        await ql.insert('sys_notification_receipt', { id: `rcp_${who}_${key}`, channel: 'inbox', state: 'delivered', ...row }, SYS);
      }
    }
    for (const who of ['none', 'admin'] as const) {
      await ql.delete('sys_member', { where: { user_id: ids[who] }, multi: true, ...SYS });
    }
    for (const who of PEOPLE) tokens[who] = await stack.signIn(mail(who), PASSWORD);
    tokens.admin = await stack.signIn();

    const execute = automation.execute.bind(automation);
    vi.spyOn(automation, 'execute').mockImplementation(async (name: any, context: any) => {
      handed.push({ name, context });
      return execute(name, context);
    });
  }, 300_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (policy === undefined) delete process.env.OS_AUTH_MEMBERSHIP_POLICY;
    else process.env.OS_AUTH_MEMBERSHIP_POLICY = policy;
  });

  it('CONTROL: the posture is the one named, and each session carries the standing the rows name', async () => {
    expect(await stack.kernel.getServiceAsync('tenancy')).toMatchObject({ posture, degraded: false });
    const standing = async (who: Who) => {
      const context = (await stack.contextFor(tokens[who])) as Row;
      return [context.accessible_org_ids, context.posture === 'PLATFORM_ADMIN'];
    };
    expect(await standing('none')).toEqual([[], false]);
    expect(await standing('never')).toEqual([[], false]);
    expect(await standing('other')).toEqual([[elsewhere], false]);
    expect(await standing('member')).toEqual([[organizationId], false]);
    expect(await standing('partner')).toEqual([[organizationId], false]);
    expect(await standing('admin')).toEqual([[], true]);
  });

  it.each(Object.keys(OUTSIDE) as Array<keyof typeof OUTSIDE>)('%s: every door refuses them with one answer whatever the name, and nothing runs', async (who) => {
    const before = await counts();
    const answers = new Set<string>();
    for (const [kind, flow] of [...Object.entries(FLOWS), ['unknown', UNKNOWN]]) {
      for (const [door, ask] of doors(flow, kind !== 'unknown')) {
        const [path, body] = ask(`by ${who}`);
        const answer = await http(tokens[who], 'POST', path, body);
        expect([answer.status, answer.code], `${door}, a flow ${kind}: ${answer.text}`).toEqual([403, 'PERMISSION_DENIED']);
        answers.add(answer.message);
      }
      if (kind === 'unknown') continue;
      const tool = await runAction(tokens[who], flow, `by ${who}`);
      expect(tool.served, `run_action, a flow ${kind}: ${tool.text}`).toBe(false);
      expect(tool.text, `run_action, a flow ${kind}`).toContain([...answers][0]);
    }
    expect([...answers]).toHaveLength(1);
    expect(await counts()).toEqual(before);
  });

  it.each(Object.keys(STARTERS) as Array<keyof typeof STARTERS>)('%s: every door starts it, and an unknown name is still a 404', async (who) => {
    for (const [door, ask] of doors(FLOWS.live, true, itemOf[who])) {
      const before = await counts();
      const [path, body] = ask(`by ${who}`);
      const answer = await http(tokens[who], 'POST', path, body);
      expect(answer.code, `${door}: ${answer.text}`).not.toBe('PERMISSION_DENIED');
      expect((await counts()).handed, `${door}: ${answer.text}`).toBe(before.handed + 1);
      expect(handed.at(-1)!.context.userId, door).toBe(ids[who]);
    }
    for (const [door, ask] of doors(UNKNOWN, false).slice(0, 2)) {
      const [path, body] = ask('nowhere');
      expect((await http(tokens[who], 'POST', path, body)).status, door).toBe(404);
    }
  });

  it('signed out: 401 at every door that needs a sign-in', async () => {
    const before = await counts();
    for (const [door, ask] of doors(FLOWS.live, true)) {
      const [path, body] = ask('signed out');
      expect((await http(undefined, 'POST', path, body)).status, door).toBe(401);
    }
    expect(await counts()).toEqual(before);
  });

  it('an endpoint that needs no sign-in: the person starts it as the guest does signed out, and the run is the guest\'s', async () => {
    const ask = async (token: string | undefined, mark: string) => {
      const from = handed.length;
      const answer = await http(token, 'POST', '/apps/fsm/out/open', { params: { mark } });
      expect(handed.slice(from), answer.text).toHaveLength(1);
      const run = String(answer.text.match(/run_[0-9a-f-]+/)?.[0] ?? '');
      const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(mark, 'MARK').replaceAll(run || '-', 'RUN'));
      return { answer, context: handed.at(-1)!.context, plain };
    };
    const guest = await ask(undefined, 'as the guest');
    expect(guest.answer.status, guest.answer.text).toBe(200);
    expect(guest.context).toMatchObject({ positions: ['guest'] });
    expect(guest.context.userId).toBeUndefined();
    for (const who of ['none', 'never'] as const) {
      const person = await ask(tokens[who], `as ${who}`);
      expect(person.answer.status, who).toBe(200);
      expect(person.plain(person.context), who).toEqual(guest.plain(guest.context));
      // Nothing the server keeps of the run names the person either.
      const kept = JSON.stringify([person.answer.body, person.context, await automation.listRuns(OPEN), await find('sys_automation_run', { flow_name: OPEN })]);
      expect(kept, who).not.toContain(ids[who]);
    }
    // A member of any organization, and an administrator, are themselves there.
    for (const who of ['other', 'member', 'admin'] as const) {
      expect((await ask(tokens[who], `as ${who}`)).context.userId, who).toBe(ids[who]);
    }
    expect(JSON.stringify(await automation.listRuns(OPEN)), 'the run log does name a caller it has').toContain(ids.member);
  });

  it('the record such a start names is asked about as the guest', async () => {
    const guest = await http(undefined, 'POST', '/apps/fsm/out/reads', { params: { itemId: item } });
    expect([guest.status, guest.code], guest.text).toEqual([404, 'RECORD_NOT_FOUND']);
    const person = await http(tokens.none, 'POST', '/apps/fsm/out/reads', { params: { itemId: item } });
    expect([person.status, person.code]).toEqual([guest.status, guest.code]);
    expect(person.text).toBe(guest.text);
  });

  it('a paused run that names no organization is not continued by a person removed from every organization', async () => {
    for (const [who, expected] of [['none', [404, 403]], ['other', [200, 200]]] as const) {
      const started = await automation.execute(ASK, { userId: ids[who] });
      const run = String(started.runId);
      expect(await automation.suspendedRunOrganization(run), 'the run names no organization').toEqual({ organizationId: null });
      // Whom the run is not served, both doors answer as for an unknown id.
      const screen = await http(tokens[who], 'GET', `/automation/${ASK}/runs/${run}/screen`);
      const resumed = await http(tokens[who], 'POST', `/automation/${ASK}/runs/${run}/resume`, { inputs: { comment: 'go' } });
      expect([screen.status, resumed.status], `${who}: ${resumed.text}`).toEqual(expected);
      expect((await automation.getRun(run))?.status, who).toBe(who === 'none' ? 'paused' : 'completed');
    }
  });

  it('the data door serves a person the inbox rows and receipts of the organizations they are in, and none of them is written there', async () => {
    const rowsOf = (body: any): Row[] => body?.records ?? body?.data?.records ?? (Array.isArray(body?.data) ? body.data : []);
    const expected = { none: [], other: ['elsewhere'], member: ['org'] } as const;
    for (const who of ['none', 'other', 'member'] as const) {
      for (const [name, prefix] of [['sys_inbox_message', 'msg'], ['sys_notification_receipt', 'rcp']] as const) {
        const listed = await http(tokens[who], 'GET', `/data/${name}?limit=50&count=true`);
        const served = rowsOf(listed.body).map((r) => String(r.id));
        expect(served.sort(), `${who} ${name}: ${listed.text}`).toEqual(expected[who].map((key) => `${prefix}_${who}_${key}`));
        const total = listed.body?.total ?? listed.body?.data?.total;
        if (total !== undefined) expect(total, `${who} ${name} total`).toBe(served.length);
        for (const key of ['org', 'elsewhere'] as const) {
          const id = `${prefix}_${who}_${key}`;
          const status = (await http(tokens[who], 'GET', `/data/${name}/${id}`)).status;
          expect(status, `${who} ${id}`).toBe((expected[who] as readonly string[]).includes(key) ? 200 : 404);
          expect((await http(tokens[who], 'PATCH', `/data/${name}/${id}`, { title: 'mine' })).status).toBe(405);
          expect((await http(tokens[who], 'DELETE', `/data/${name}/${id}`)).status).toBe(405);
        }
      }
    }
    // Marking read, at the inbox door, is bounded the same way.
    for (const [who, flipped] of [['other', 0], ['member', 1]] as const) {
      const marked = await http(tokens[who], 'POST', '/notifications/read', { ids: [`n_${who}_org`] });
      expect([marked.status, marked.body?.data?.readCount], who).toEqual([200, flipped]);
      expect((await find('sys_notification_receipt', { id: `rcp_${who}_org` }))[0].state).toBe(flipped ? 'read' : 'delivered');
    }
  });

  it('a queued notice is sent to a current member and to a platform administrator, and to nobody who has left', async () => {
    const messaging: any = await stack.kernel.getServiceAsync('messaging');
    expect(messaging.outbox, 'delivery goes through the outbox').toBeTruthy();
    const recipients = ['member', 'partner', 'admin', 'none', 'never', 'other'] as const;
    for (const who of recipients) {
      await messaging.outbox.enqueue({
        notificationId: `queued_${who}`, recipientId: ids[who], channel: 'inbox', topic: 'approval.requested',
        payload: { title: `queued for ${who}` }, organizationId,
      });
    }
    let rows: Row[] = [];
    for (let i = 0; i < 200; i++) {
      rows = (await find('sys_notification_delivery')).filter((r) => String(r.notification_id).startsWith('queued_'));
      if (rows.length === recipients.length && rows.every((r) => ['success', 'suppressed', 'dead'].includes(r.status))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const statuses = Object.fromEntries(rows.map((r) => [String(r.notification_id).replace('queued_', ''), r.status]));
    expect(statuses).toEqual({ member: 'success', partner: 'success', admin: 'success', none: 'suppressed', never: 'suppressed', other: 'suppressed' });
    const delivered = (await find('sys_inbox_message')).filter((r) => String(r.title).startsWith('queued for ')).map((r) => r.user_id).sort();
    expect(delivered).toEqual([ids.member, ids.partner, ids.admin].sort());
  });
});
