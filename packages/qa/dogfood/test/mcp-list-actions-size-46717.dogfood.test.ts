// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#46717] An agent's first question to an app, `list_actions`, answered in a
// size its client keeps in the conversation, on a real app.
//
// The platform's own actions (`sys_user`, `sys_member`, `sys_approval_request`,
// …) are in every app's list. Before, each came as its full row in indented
// JSON: 45 KB on the showcase for an administrator. An MCP client cuts or moves
// a tool answer it finds too long (the smallest limit found documented is
// 10,000 tokens), so the agent lost the app's own actions among them.
//
// What this file pins, through the live MCP transport on the booted showcase:
//
//   - the plain answer stays within `BUDGET_BYTES` for an administrator, a
//     plain member and an AI service account. ⛔ A red here is answered by a
//     shorter row, never by a larger number: the number is half of what the
//     smallest documented client limit lets through;
//   - nothing was dropped to get there: the full rows, asked for by object,
//     are the same actions;
//   - the two steps: the short list, one full row, and the call that row
//     describes;
//   - what is left out of a platform action's description on its short row is
//     never what the action ends for good (the last block, with no boot).
//
// The showcase lists the most actions of the example apps. The CRM is the second
// app: the same platform rows beside another app's.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin, MCPServerRuntime } from '@objectstack/mcp';
import * as platformObjects from '@objectstack/platform-objects';
import { SysApprovalRequest } from '@objectstack/plugin-approvals';
import crmStack from '@objectstack/example-crm';
import { bootShowcase } from './showcase-boot.js';

/** What the plain `list_actions` answer may weigh, in UTF-8 bytes. */
const BUDGET_BYTES = 16 * 1024;

type Caller = { bearer: string } | { key: string };
type Who = 'administrator' | 'member' | 'service account';
const EVERYONE: Who[] = ['administrator', 'member', 'service account'];

/**
 * Every action of a platform object that asks the person first, and the words
 * of its description an agent must find on the short row: what the call ends,
 * whether that comes back, what it cannot be sent without. An empty list says
 * the call ends nothing that the person, or an administrator, cannot set back
 * by the opposite call.
 *
 * ⛔ A new action is answered by an entry here, and a red one by putting the
 * words within the first 300 characters of `ai.description`, never by taking
 * them off this list.
 */
const MUST_STAY_ON_THE_SHORT_ROW: Record<string, string[]> = {
  'sys_account.unlink_account': ['can no longer sign in with that provider until they link it again'],
  'sys_api_key.revoke_api_key': ['loses access immediately', 'can be restored later'],
  'sys_approval_request.approval_approve': [],
  'sys_approval_request.approval_reassign': [],
  'sys_approval_request.approval_recall': ['Approvers can no longer act on it', 'may go back to the values it had before the request'],
  'sys_approval_request.approval_reject': ['The param comment, the reason for the rejection, is required', 'A rejection is final for every approver'],
  'sys_approval_request.approval_resubmit': [],
  'sys_approval_request.approval_send_back': [],
  'sys_invitation.cancel_invitation': ['can no longer accept it'],
  'sys_invitation.invite_user': [],
  'sys_invitation.reject_invitation': ['joining later needs a new invitation'],
  'sys_member.invite_user': [],
  'sys_member.remove_member': ['lose all access', 'are ended for good', 'Adding them back does not restore those', 'Tell the human this'],
  'sys_notification.send_in_app_message': [],
  'sys_oauth_application.delete_oauth_application': ['all tokens and consents issued to it are invalidated', 'This cannot be undone'],
  'sys_oauth_application.disable_oauth_application': ['stop working until it is re-enabled'],
  'sys_organization.invite_user': [],
  'sys_organization.leave_organization': ['lose all access', 'are ended for good', 'Joining again does not restore those', 'Tell the human this'],
  'sys_organization.rename_organization': [],
  'sys_organization.update_organization': ['Changing the slug changes the addresses that name the organization'],
  'sys_scim_connection_credential.revoke_scim_credential': ['provisioning through it stops', 'It cannot be undone'],
  'sys_session.revoke_my_other_sessions': [],
  'sys_session.revoke_session': [],
  'sys_sso_provider.delete_sso_provider': [
    'unlinks every user who signed in through it', 'ends every session signed in through it',
    'IdP group mappings and the grants they gave are removed', 'lose their calendar links for good',
  ],
  'sys_team.remove_team': ['lose the team-scoped access', 'This cannot be undone'],
  'sys_team_member.remove_team_member': ['lose the team-scoped access'],
  'sys_user.ban_user': [
    'suspends the AI service accounts', 'disables the OAuth applications', 'revokes the SCIM credentials',
    'none of these comes back when the ban ends',
  ],
  'sys_user.invite_user': [],
  'sys_user.set_user_manager': [],
  'sys_user.unban_user': ['restores no SCIM credential the ban ended'],
  'sys_user.unlock_user': [],
};

describe('[#46717] list_actions on the showcase: names first, inside a size a client keeps', () => {
  let stack: VerifyStack;
  const callers = {} as Record<Who, Caller>;
  let memberId: string;

  const tool = async (who: Who, name: string, args: Record<string, unknown> = {}) => {
    const as = callers[who];
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...('bearer' in as ? { Authorization: `Bearer ${as.bearer}` } : { 'x-api-key': as.key }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    expect(res.status).toBe(200);
    const rpc: any = await res.json();
    expect(rpc.error, JSON.stringify(rpc.error)).toBeUndefined();
    const text = String(rpc.result?.content?.[0]?.text ?? '');
    let payload: any;
    try { payload = JSON.parse(text); } catch { payload = undefined; }
    return { isError: rpc.result?.isError === true, payload, text };
  };
  const list = async (who: Who, args: Record<string, unknown> = {}) => {
    const answer = await tool(who, 'list_actions', args);
    expect(answer.isError, answer.text).toBe(false);
    return { ...answer, rows: answer.payload.actions as any[] };
  };
  const key = (row: any) => `${row.objectName}.${row.name}`;

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new MCPServerPlugin()] });
    const admin = await stack.signIn();
    callers.administrator = { bearer: admin };
    const member = await stack.signUp('list-actions-member@verify.test', 'list-actions-member-pw-1');
    callers.member = { bearer: member };
    memberId = String(((await (await stack.apiAs(member, 'GET', '/auth/get-session')).json()) as any)?.user?.id);
    const session: any = await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json();
    const registered: any = await (await stack.apiAs(admin, 'POST', '/auth/service-account/register', { name: 'Listing bot', ownerId: session?.user?.id })).json();
    const minted: any = await (await stack.apiAs(admin, 'POST', '/auth/service-account/create-key', { userId: registered?.data?.userId, name: 'listing' })).json();
    callers['service account'] = { key: String(minted?.data?.key) };
  }, 300_000);

  afterAll(async () => { await stack?.stop?.(); });

  it.each(EVERYONE)('%s: the plain answer is within the budget, and the app\'s own actions come first', async (who) => {
    const { text, rows, payload } = await list(who);
    const bytes = Buffer.byteLength(text, 'utf8');
    expect(bytes, `list_actions answers ${bytes} bytes to the ${who}`).toBeLessThanOrEqual(BUDGET_BYTES);
    // Not small because it is empty: the platform's actions are there, after the app's.
    expect(payload.totalCount).toBe(rows.length);
    const platform = rows.map((r) => r.objectName.startsWith('sys_'));
    expect(platform.filter(Boolean).length).toBeGreaterThan(10);
    expect(platform.filter((is) => !is).length).toBeGreaterThan(0);
    expect(platform.indexOf(true)).toBeGreaterThan(platform.lastIndexOf(false));
  });

  it('administrator: every platform action listed as asking the person first has its entry in MUST_STAY_ON_THE_SHORT_ROW', async () => {
    const asks = (await list('administrator')).rows.filter((r) => r.objectName.startsWith('sys_') && r.requiresConfirmation === true);
    expect(asks.length).toBeGreaterThan(10);
    expect(asks.map(key).filter((k) => !(k in MUST_STAY_ON_THE_SHORT_ROW))).toEqual([]);
  });

  it.each(EVERYONE)('%s: the full rows are the same actions, each saying more than its short row', async (who) => {
    const { rows } = await list(who);
    const full = new Map<string, any>();
    for (const objectName of new Set(rows.map((r) => r.objectName))) {
      for (const row of (await list(who, { objectName })).rows) full.set(key(row), row);
    }
    expect([...full.keys()].sort()).toEqual(rows.map(key).sort());
    for (const short of rows) {
      const row = full.get(key(short));
      expect(row, key(short)).toMatchObject({ name: short.name, objectName: short.objectName, aiExposed: true });
      expect(row.type, key(short)).toBeTruthy();
      expect((row.params ?? []).map((p: any) => p.name), key(short)).toEqual(short.params ?? []);
      expect(row.unavailable?.code, key(short)).toBe(short.unavailable?.code);
      if (short.unavailable) expect(row.unavailable.reason, key(short)).toBeTruthy();
      expect(row.description.startsWith(short.description.replace(/ …$/, '')), key(short)).toBe(true);
    }
  });

  it.each(EVERYONE)('%s: the two steps end in a run: the short list, the full row, the call', async (who) => {
    const short = (await list(who)).rows[0];
    expect(short.objectName.startsWith('sys_')).toBe(false);
    const { rows: [full, ...others] } = await list(who, { actionName: short.name });
    expect(others).toEqual([]);
    expect(full).toMatchObject({ name: short.name, objectName: short.objectName, requiresRecord: false, requiresConfirmation: false });
    const ran = await tool(who, 'run_action', { actionName: full.name, objectName: full.objectName });
    expect(ran.isError, ran.text).toBe(false);
    expect(ran.payload).toMatchObject({ ok: true, action: short.name });
  });

  it('a platform action with params: the full row types what the short one names, and a call that follows it runs', async () => {
    const short = (await list('member')).rows.find((r) => r.name === 'update_my_profile');
    expect(short).toMatchObject({ objectName: 'sys_user', requiresRecord: true, params: ['name', 'image'] });
    const { rows: [full] } = await list('member', { actionName: short.name, objectName: short.objectName });
    expect(full.params[0]).toMatchObject({ name: 'name', type: 'string' });
    const ran = await tool('member', 'run_action', { actionName: short.name, objectName: short.objectName, recordId: memberId, params: { name: 'Renamed' } });
    expect(ran.isError, ran.text).toBe(false);
  });

  it('a member and a service account are listed no more than an administrator, and an action left out answers as run_action does', async () => {
    const administrator = new Set((await list('administrator')).rows.map(key));
    for (const who of ['member', 'service account'] as const) {
      const own = (await list(who)).rows.map(key);
      expect(own.filter((k) => !administrator.has(k))).toEqual([]);
      const ask = { actionName: 'ban_user', objectName: 'sys_user' };
      expect(own).not.toContain('sys_user.ban_user');
      const listed = await tool(who, 'list_actions', ask);
      expect(listed.payload.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(listed).toEqual(await tool(who, 'run_action', ask));
    }
  });
});

describe('[#46717] list_actions on the CRM: the same budget', () => {
  let stack: VerifyStack;
  let admin: string;

  beforeAll(async () => {
    stack = await bootStack(crmStack as never, { extraPlugins: [new MCPServerPlugin()] });
    admin = await stack.signIn();
  }, 300_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('administrator: the plain answer is within the budget', async () => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_actions', arguments: {} } }),
    });
    const text = String(((await res.json()) as any).result.content[0].text);
    expect(JSON.parse(text).totalCount).toBeGreaterThan(10);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(BUDGET_BYTES);
  });
});

describe('[#46717] a short row of the platform\'s says what its action ends for good', () => {
  type Declared = { name: string; mode?: string; variant?: string; ai?: { exposed?: boolean; description?: string; requiresConfirmation?: boolean } };
  // Widened before it is walked: the union of every platform object's own type is the largest one this package would check.
  const objects = [...Object.values(platformObjects as Record<string, unknown>), SysApprovalRequest] as Array<{ name?: string; actions?: Declared[] }>;
  const exposed = new Map(objects
    .filter((o) => typeof o?.name === 'string' && Array.isArray(o.actions))
    .flatMap((o) => o.actions!.filter((a) => a.ai?.exposed === true).map((a) => [`${o.name}.${a.name}`, { objectName: o.name!, action: a }] as const)));
  /** Each action's description on the short row the real tool answers. */
  const short = new Map<string, string>();

  beforeAll(async () => {
    const listed = [...exposed.values()].map(({ objectName, action }) => ({
      name: action.name, objectName, namespace: 'sys', description: action.ai!.description, aiExposed: true, platformOwned: true,
    }));
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_actions', arguments: {} } };
    const res = await new MCPServerRuntime({ name: 'objectstack-test', version: '0.0.0' }).handleHttpRequest(
      new Request('http://localhost/api/v1/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify(body),
      }),
      { bridge: { listActions: async () => listed, runAction: async () => ({}) } as never, parsedBody: body },
    );
    const { actions } = JSON.parse(((await res.json()) as any).result.content[0].text);
    for (const row of actions) short.set(`${row.objectName}.${row.name}`, row.description);
  });

  it('every exposed action that asks the person first is in the table, and nothing else is', () => {
    const asks = [...exposed].filter(([, { action: a }]) => a.ai?.requiresConfirmation ?? (a.mode === 'delete' || a.variant === 'danger'));
    expect(asks.map(([k]) => k).sort()).toEqual(Object.keys(MUST_STAY_ON_THE_SHORT_ROW).sort());
    expect([...short.keys()].sort()).toEqual([...exposed.keys()].sort());
  });

  it.each(Object.entries(MUST_STAY_ON_THE_SHORT_ROW).filter(([, words]) => words.length > 0))('%s', (action, words) => {
    for (const said of words) expect(short.get(action), action).toContain(said);
  });

  it('no sentence that says so, in any exposed action, is one the short row leaves out', () => {
    const says = /undone|for good|not restore|cannot be restored|comes? back|\bis required|\bis final|tell the human/i;
    const left: string[] = [];
    let cut = 0;
    for (const [action, { action: { ai } }] of exposed) {
      const kept = short.get(action)!.replace(/ …$/, '');
      expect(ai!.description!.startsWith(kept), action).toBe(true);
      const rest = ai!.description!.slice(kept.length);
      if (rest) cut += 1;
      if (says.test(rest)) left.push(`${action}:${rest}`);
    }
    expect(left).toEqual([]);
    // Not empty because nothing is cut.
    expect(cut).toBeGreaterThan(5);
  });
});
