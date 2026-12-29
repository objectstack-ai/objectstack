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
//     describes.
//
// The showcase lists the most actions of the example apps. The CRM is the second
// app: the same platform rows beside another app's.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import crmStack from '@objectstack/example-crm';
import { bootShowcase } from './showcase-boot.js';

/** What the plain `list_actions` answer may weigh, in UTF-8 bytes. */
const BUDGET_BYTES = 16 * 1024;

type Caller = { bearer: string } | { key: string };
type Who = 'administrator' | 'member' | 'service account';
const EVERYONE: Who[] = ['administrator', 'member', 'service account'];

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
