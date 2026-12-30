// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46717] `list_actions` answers one short row per action, and the full rows
 * of the actions a call names.
 *
 * Driven through `MCPServerRuntime.handleHttpRequest` over JSON-RPC, the path
 * an external client hits. The bridge is a double; what the real one lists and
 * refuses is pinned in `packages/runtime/src/mcp-list-actions-names-first-46717.test.ts`,
 * and the size of the answer on a real app in
 * `packages/qa/dogfood/test/mcp-list-actions-size-46717.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';

import { CUT_MARK, SHORT_LIST_NOTE } from './action-list-answer.js';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpActionSummary } from './mcp-http-tools.js';

const APP_TEXT = 'Places an order for a customer. '.repeat(20).trim();
const PLATFORM_TEXT =
  'Invites a person to the organization, e.g. a new colleague. '
  + 'They get an e-mail with a link and join when they open it. '
  + 'The invitation expires. ' + 'A second one replaces the first. '.repeat(8).trim();

/** The full rows, platform first, so the order the tool answers is the tool's own. */
const INVITE_USER: McpActionSummary = {
  name: 'invite_user', objectName: 'sys_user', namespace: 'sys', face: 'sys-user-invite-user', type: 'api', aiExposed: true,
  description: PLATFORM_TEXT, requiresRecord: false, requiresConfirmation: true, platformOwned: true,
};
const INVITE_MEMBER: McpActionSummary = { ...INVITE_USER, objectName: 'sys_member', face: 'sys-member-invite-user' };
const HIDDEN: McpActionSummary = { name: 'rotate_key', objectName: 'sys_api_key', namespace: 'sys', type: 'script', platformOwned: true };
const PLACE_ORDER: McpActionSummary = {
  name: 'place_order', objectName: 'shop_order', namespace: 'shop', face: 'shop-order-place-order', type: 'script',
  label: 'Place order', description: APP_TEXT, aiExposed: true, requiresRecord: true, requiresConfirmation: false,
  displayOnlyConditions: ['visible'],
  params: [
    { name: 'lines', type: 'array', required: true, description: 'Lines — List of objects' },
    { name: 'note', type: 'string', required: false },
  ],
};
const GREET: McpActionSummary = { name: 'greet', objectName: 'global', namespace: 'shop', type: 'script', label: 'Greet', params: [] };
const EXPORT: McpActionSummary = {
  name: 'export', objectName: 'shop_order', namespace: 'shop', type: 'api', label: 'Export',
  unavailable: { code: 'ACTION_DISABLED', reason: 'An administrator has disabled this action.' },
};
const ROWS = [INVITE_USER, INVITE_MEMBER, HIDDEN, PLACE_ORDER, GREET, EXPORT];

/** A full row as the tool answers it: every member the bridge hands over but the one it only sorts and cuts by. */
const served = ({ platformOwned: _platformOwned, ...row }: McpActionSummary) => row;

type Bridge = { listActions(): Promise<McpActionSummary[]> } & Record<string, unknown>;

function bridgeOf(rows: McpActionSummary[], over: Record<string, unknown> = {}): Bridge & { asked: unknown[][]; runs: string[] } {
  const asked: unknown[][] = [];
  const runs: string[] = [];
  return {
    asked, runs,
    async listObjects() { return []; }, async describeObject() { return null; }, async query() { return { records: [] }; },
    async get() { return null; }, async create() { return {}; }, async update() { return {}; }, async remove() { return {}; },
    async listActions() { return rows; },
    async runAction(name: string) { runs.push(name); return { ok: true }; },
    async refuseUnlistedAction(name: string, input: unknown) { asked.push([name, input]); },
    ...over,
  };
}

async function callTool(name: string, args: Record<string, unknown>, bridge: Bridge) {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  const res = await new MCPServerRuntime({ name: 'objectstack-test', version: '0.0.0' }).handleHttpRequest(
    new Request('http://localhost/api/v1/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    }),
    { bridge: bridge as never, parsedBody: body },
  );
  const { result } = await res.json() as any;
  const text = String(result.content[0].text);
  let answer: any;
  try { answer = JSON.parse(text); } catch { answer = undefined; }
  return { isError: result.isError === true, text, answer };
}
const listActions = (args: Record<string, unknown>, bridge: Bridge = bridgeOf(ROWS)) => callTool('list_actions', args, bridge);

describe('[#46717] list_actions with no arguments: one short row per action', () => {
  it('every action the caller may see, the app\'s own first, and nothing else', async () => {
    const { answer } = await listActions({});
    expect(answer.actions.map((a: any) => [a.name, a.objectName])).toEqual([
      ['place_order', 'shop_order'], ['greet', 'global'], ['export', 'shop_order'],
      ['invite_user', 'sys_user'], ['invite_user', 'sys_member'],
    ]);
    expect(answer.totalCount).toBe(5);
    expect(Object.keys(answer).sort()).toEqual(['actions', 'note', 'totalCount']);
  });

  it('a row is what it takes to choose the action: params by name, a refusal by code, a flag only when true', async () => {
    const { answer } = await listActions({});
    expect(answer.actions.slice(0, 3)).toEqual([
      {
        name: 'place_order', objectName: 'shop_order', namespace: 'shop', description: APP_TEXT,
        requiresRecord: true, params: ['lines', 'note'],
      },
      { name: 'greet', objectName: 'global', namespace: 'shop', description: 'Greet' },
      { name: 'export', objectName: 'shop_order', namespace: 'shop', description: 'Export', unavailable: { code: 'ACTION_DISABLED' } },
    ]);
  });

  it('says how to read a row and how to get the rest, in the answer itself', async () => {
    const { answer } = await listActions({});
    expect(answer.note).toBe(SHORT_LIST_NOTE);
    // Each member a short row leaves out is named, and so is what an absent flag means.
    for (const word of ['actionName', 'objectName', 'param types', 'displayOnlyConditions', 'unavailable.reason', 'only when true', CUT_MARK.trim()]) {
      expect(SHORT_LIST_NOTE).toContain(word);
    }
  });

  it('a name on several rows carries the face that tells them apart; a name on one does not', async () => {
    const { answer } = await listActions({});
    expect(answer.actions.map((a: any) => a.face)).toEqual([undefined, undefined, undefined, 'sys-user-invite-user', 'sys-member-invite-user']);
  });

  it('a long platform description stops after a whole sentence and says it goes on; an app\'s never is cut', async () => {
    const { answer } = await listActions({});
    const [placeOrder, , , inviteUser] = answer.actions;
    expect(placeOrder.description).toBe(APP_TEXT);
    expect(APP_TEXT.length).toBeGreaterThan(PLATFORM_TEXT.length);
    expect(inviteUser.description.endsWith(`.${CUT_MARK}`)).toBe(true);
    const kept = inviteUser.description.slice(0, -CUT_MARK.length);
    expect(PLATFORM_TEXT.startsWith(kept)).toBe(true);
    expect(kept.length).toBeGreaterThan(260);
    expect(kept.length).toBeLessThanOrEqual(300);
  });

  /** The short descriptions of platform actions with these texts. */
  const shortTexts = async (...texts: string[]) =>
    (await listActions({}, bridgeOf(texts.map((description) => ({ ...INVITE_USER, description }))))).answer.actions.map((a: any) => a.description);
  /** One sentence of `length` characters. */
  const sentence = (length: number, word = 'wort') => `${`S${word} `.repeat(length).slice(0, length - 1)}.`;

  it('300 characters are whole and unmarked; one more, and what fits in whole sentences is kept', async () => {
    const [a, b] = [sentence(99), sentence(200)];
    expect(await shortTexts('Bans a person.', `${a} ${b}`, `${a} ${b} C.`)).toEqual(['Bans a person.', `${a} ${b}`, `${a} ${b}${CUT_MARK}`]);
    expect(await shortTexts(`${a} ${sentence(201)}`)).toEqual([`${a}${CUT_MARK}`]);
  });

  it('never stops inside a sentence: the first one is kept whole however long it is, and a text of one is not cut', async () => {
    const long = sentence(400, 'erd');
    expect(await shortTexts(`${long} Next one.`, long, 'wort '.repeat(90).trim())).toEqual([`${long}${CUT_MARK}`, long, 'wort '.repeat(90).trim()]);
  });

  it('a full stop is a sentence\'s end only before a capital and after no abbreviation; a CJK one always is', async () => {
    // Only the first sentence ends within the limit; the stop inside the second is none.
    const long = sentence(300);
    for (const inside of ['At 3.5 V. and more it stops', "It takes a name, e.g. Meyer's", 'It wants one, i.e. Any']) {
      expect(await shortTexts(`Locks it. ${inside} ${long}`), inside).toEqual([`Locks it.${CUT_MARK}`]);
    }
    const cjk = '字'.repeat(150);
    expect(await shortTexts(`${cjk}。${cjk}`, `${cjk}。${cjk}。`, `${cjk}${cjk}。`)).toEqual([`${cjk}。${CUT_MARK}`, `${cjk}。${CUT_MARK}`, `${cjk}${cjk}。`]);
  });

  it('whose an action is, is what the bridge says, not the object: an app\'s action on a system object is the app\'s', async () => {
    const hire: McpActionSummary = { ...INVITE_USER, name: 'hire', face: 'sys-user-hire', namespace: 'crm', description: `${PLATFORM_TEXT} It cannot be undone.`, platformOwned: undefined };
    const send: McpActionSummary = { ...INVITE_USER, name: 'send', face: 'send', namespace: undefined, objectName: 'global' };
    const { answer } = await listActions({}, bridgeOf([INVITE_USER, send, hire, PLACE_ORDER]));
    expect(answer.actions.map((a: any) => a.name)).toEqual(['hire', 'place_order', 'invite_user', 'send']);
    expect(answer.actions[0].description).toBe(hire.description);
    expect(answer.actions[3].description).toBe(answer.actions[2].description);
  });

  it('is compact JSON, and an empty list is one plain answer with no note', async () => {
    const full = await listActions({});
    expect(full.text).toBe(JSON.stringify(full.answer));
    expect((await listActions({}, bridgeOf([]))).text).toBe('{"actions":[],"totalCount":0}');
  });

  it('a face two actions derive is still refused once, by name, and is on neither row', async () => {
    const other = { ...PLACE_ORDER, objectName: 'shop_order_place', name: 'order' };
    const { answer } = await listActions({}, bridgeOf([PLACE_ORDER, other]));
    expect(answer.refusedFaces).toHaveLength(1);
    expect(answer.refusedFaces[0].face).toBe(PLACE_ORDER.face);
    for (const row of answer.actions) expect(row).not.toHaveProperty('face');
  });
});

describe('[#46717] list_actions asked for an action, an object\'s or a namespace\'s: the full rows', () => {
  it('by name: the row as the bridge hands it over, every member', async () => {
    const { answer, text } = await listActions({ actionName: 'place_order' });
    expect(answer).toEqual({ actions: [PLACE_ORDER], totalCount: 1 });
    expect(text).toBe(JSON.stringify(answer));
  });

  it('a name on several objects gives every row of it; the object or the face gives one', async () => {
    expect((await listActions({ actionName: 'invite_user' })).answer.actions).toEqual([INVITE_USER, INVITE_MEMBER].map(served));
    expect((await listActions({ actionName: 'invite_user', objectName: 'sys_member' })).answer.actions).toEqual([served(INVITE_MEMBER)]);
    expect((await listActions({ actionName: 'sys-member-invite-user' })).answer.actions).toEqual([served(INVITE_MEMBER)]);
  });

  it('an object or a namespace alone gives all of its rows', async () => {
    expect((await listActions({ objectName: 'shop_order' })).answer.actions).toEqual([PLACE_ORDER, EXPORT]);
    expect((await listActions({ namespace: 'shop' })).answer.actions).toEqual([PLACE_ORDER, GREET, EXPORT]);
  });

  it('inside a namespace an object with no such action falls back to the object-less one, which run_action runs', async () => {
    expect((await listActions({ actionName: 'greet', objectName: 'shop_order', namespace: 'shop' })).answer.actions).toEqual([GREET]);
    expect((await listActions({ actionName: 'greet', objectName: 'shop_order' })).isError).toBe(true);
  });

  it('but not where the bridge refuses that address: the object has one of that name the caller is not listed', async () => {
    const refusal = Object.assign(new Error('not exposed'), { code: 'PERMISSION_DENIED', status: 403 });
    const asked: unknown[] = [];
    const bridge = bridgeOf(ROWS, { async refuseUnlistedAction(...args: unknown[]) { asked.push(args); throw refusal; } });
    const { isError, answer } = await listActions({ actionName: 'greet', objectName: 'shop_order', namespace: 'shop' }, bridge);
    expect(isError).toBe(true);
    expect(answer.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(asked).toEqual([['greet', { objectName: 'shop_order', namespace: 'shop' }]]);
    // A row at the address asked for needs no second question.
    expect((await listActions({ actionName: 'greet', namespace: 'shop' }, bridge)).answer.actions).toEqual([GREET]);
  });

  it('unavailable.reason is on the full row', async () => {
    expect((await listActions({ actionName: 'export' })).answer.actions[0].unavailable).toEqual(EXPORT.unavailable);
  });

  it('a full row whose face another action derives too carries the refusal beside it', async () => {
    const other = { ...PLACE_ORDER, objectName: 'shop_order_place', name: 'order' };
    const bridge = bridgeOf([PLACE_ORDER, other, INVITE_USER]);
    const asked = (await listActions({ actionName: 'place_order' }, bridge)).answer;
    expect(asked.actions[0]).not.toHaveProperty('face');
    expect(asked.refusedFaces).toHaveLength(1);
    expect((await listActions({ actionName: 'invite_user' }, bridge)).answer).not.toHaveProperty('refusedFaces');
  });

  it('an empty name or object names nothing and an empty namespace holds nothing, as on run_action; a near-miss key is told the right one', async () => {
    expect((await listActions({ actionName: '', objectName: '' })).answer.note).toBe(SHORT_LIST_NOTE);
    for (const ask of [{ namespace: '' }, { objectName: 'shop_order', namespace: '' }]) {
      expect((await listActions(ask)).answer.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    }
    const seen = bridgeOf(ROWS);
    await listActions({ actionName: 'place_order', namespace: '' }, seen);
    expect(seen.asked).toEqual([['place_order', { namespace: '' }]]);
    const refused = await listActions({ action: 'place_order' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('actionName');
  });
});

describe('[#46717] list_actions asked for an action it does not list answers as run_action does', () => {
  /** Both tools asked for one address: refused, in the same text. */
  const refusedAlike = async (ask: Record<string, unknown>, bridge: Bridge = bridgeOf(ROWS)) => {
    const listed = await listActions(ask, bridge);
    expect(listed.isError).toBe(true);
    expect(listed.text).toBe((await callTool('run_action', ask, bridge)).text);
    return listed.answer.error;
  };
  const refusal = Object.assign(new Error('No action named "gone".'), { code: 'RESOURCE_NOT_FOUND', status: 404 });

  it('hands the address to the bridge and relays its refusal; nothing runs', async () => {
    const bridge = bridgeOf(ROWS, { async refuseUnlistedAction() { throw refusal; } });
    const { isError, answer } = await listActions({ actionName: 'gone', objectName: 'shop_order', namespace: 'shop' }, bridge);
    expect(isError).toBe(true);
    expect(answer.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404, message: refusal.message });
    expect(bridge.runs).toEqual([]);
    const seen = bridgeOf(ROWS);
    await listActions({ actionName: 'gone', namespace: 'shop' }, seen);
    expect(seen.asked).toEqual([['gone', { namespace: 'shop' }]]);
  });

  it('a hidden action of a system object: run_action\'s own sentence, and the bridge\'s capability refusal where it has one', async () => {
    const ask = { actionName: 'rotate_key', objectName: 'sys_api_key' };
    expect(await refusedAlike(ask)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    const capability = { code: 'PERMISSION_DENIED', status: 403, message: 'requires capability [manage_keys]' };
    expect((await refusedAlike(ask, bridgeOf(ROWS, { async capabilityRefusal() { return capability; } }))).message).toContain('manage_keys');
  });

  it('a face no row carries, and a face with another object: refused as run_action refuses them', async () => {
    expect(await refusedAlike({ actionName: 'shop-order-gone' })).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    expect((await refusedAlike({ actionName: 'sys-member-invite-user', objectName: 'sys_user' })).message).toContain('sys_member');
  });

  it.each([
    ['a name the bridge has no refusal for', { actionName: 'gone' }],
    ['an object', { objectName: 'hr_secret' }],
    ['a namespace', { namespace: 'hr' }],
  ])('%s: one 404 that names only what was sent', async (_what, ask) => {
    const { isError, answer } = await listActions(ask, bridgeOf(ROWS, { refuseUnlistedAction: undefined }));
    expect(isError).toBe(true);
    expect(answer.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    expect(answer.error.message).toContain(Object.values(ask)[0]);
  });
});
