// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The MCP `delete_record` tool refuses a call without `confirm: true` with
// `run_action`'s confirmation refusal, and REST `DELETE /data/:object/:id`
// stays outside that gate — proven together on a booted showcase, through the
// live `/api/v1/mcp` transport and the live REST data door, for one caller.
//
// ## Why this file and not only the package's own pins
//
// `@objectstack/mcp` and `@objectstack/runtime` do not depend on each other,
// so the door's pins (`packages/mcp/src/mcp-delete-record-confirmation.test.ts`)
// compare the delete refusal with a DOUBLE of the runtime gate. Here the
// runtime gate is the real one: `run_action` on an action the configuration
// declares `ai.requiresConfirmation: true` reaches `actionConfirmationRefusal`
// in `@objectstack/runtime`, and its served refusal is held against the
// `delete_record` refusal served by the same transport to the same caller.
//
// The derived configuration flags the showcase's own AI-exposed, object-less
// action (`showcase_portfolio_snapshot`) as gated; nothing else changes.
//
// [ADR-0151 D3 rule 3, as the maintainer extended it to the delete tools] An
// AI service account acting for itself, on its own key, is refused by both
// delete tools whatever it sends, `confirm: true` included (`428`,
// `details.reason: 'service_account'`), on a record it may delete; the same
// key's REST `DELETE` is unchanged and deletes it.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import { type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { AI_ACTION_CONFIRMATION_MEMBER } from '@objectstack/spec/contracts';
import { bootShowcase } from './showcase-boot.js';

const OBJECT = 'showcase_private_note';
const GATED_ACTION = 'showcase_portfolio_snapshot';
const SYS = { context: { isSystem: true } } as const;
/** The account's one grant: its own notes, deletes included (no bit the agent ceiling clears). */
const ACCOUNT_SET = {
  name: 'mdcd_notes_bot',
  label: 'Notes bot',
  objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};
const idOf = (b: any) => b?.id ?? b?.record?.id ?? b?.data?.id ?? b?.recordId;

describe('MCP delete_record takes run_action\'s confirmation gate; REST DELETE stays outside it', () => {
  let stack: VerifyStack;
  let admin: string;
  let accountKey: string;

  /** One `tools/call` over the live MCP transport; the tool's text content, parsed. */
  const tool = async (name: string, args: Record<string, unknown>, as: { key: string } | undefined = undefined) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(as ? { 'x-api-key': as.key } : { Authorization: `Bearer ${admin}` }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    expect(res.status).toBe(200);
    const rpc: any = await res.json();
    expect(rpc.error, JSON.stringify(rpc.error)).toBeUndefined();
    const text = String(rpc.result?.content?.[0]?.text ?? '');
    let payload: any;
    try { payload = JSON.parse(text); } catch { payload = { message: text }; }
    return { isError: rpc.result?.isError === true, payload, text };
  };

  const createNote = async (title: string): Promise<string> => {
    const res = await stack.apiAs(admin, 'POST', `/data/${OBJECT}`, { title });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const id = idOf(await res.json());
    expect(id, 'created note id').toBeTruthy();
    return String(id);
  };
  const readStatus = async (id: string) => (await stack.apiAs(admin, 'GET', `/data/${OBJECT}/${id}`)).status;

  beforeAll(async () => {
    const declared = showcaseStack as unknown as { actions?: any[]; permissions?: any[] };
    const actions = (declared.actions ?? []).map((a) =>
      a?.name === GATED_ACTION ? { ...a, ai: { ...(a.ai ?? {}), requiresConfirmation: true } } : a,
    );
    expect(actions.some((a) => a?.name === GATED_ACTION && a.ai?.exposed === true), 'the fixture action moved').toBe(true);
    stack = await bootShowcase(
      { extraPlugins: [new MCPServerPlugin()] },
      {
        ...(showcaseStack as unknown as Record<string, unknown>),
        actions,
        permissions: [...(declared.permissions ?? []), ACCOUNT_SET],
      },
    );
    admin = await stack.signIn();

    // An AI service account acting for itself (ADR-0151): registered by the
    // administrator, its key minted for it.
    const adminId = String(((await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json()) as any)?.user?.id ?? '');
    const registered = await stack.apiAs(admin, 'POST', '/auth/service-account/register', { name: 'Notes bot', ownerId: adminId });
    const registeredBody: any = await registered.json();
    expect(registered.status, JSON.stringify(registeredBody)).toBe(201);
    const accountId = String(registeredBody.data.userId);
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    await ql.insert('sys_user_permission_set', { user_id: accountId, permission_set: ACCOUNT_SET.name }, SYS);
    const minted = await stack.apiAs(admin, 'POST', '/auth/service-account/create-key', {
      userId: accountId,
      name: 'notes bot key',
    });
    const mintedBody: any = await minted.json();
    expect(minted.status, JSON.stringify(mintedBody)).toBe(201);
    accountKey = String(mintedBody.data.key);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('refuses an unconfirmed delete_record with ACTION_CONFIRMATION_REQUIRED, and the record is intact', async () => {
    const id = await createNote('mcp delete unconfirmed');

    const refused = await tool('delete_record', { objectName: OBJECT, recordId: id });

    expect(refused.isError, refused.text).toBe(true);
    expect(refused.payload.error).toMatchObject({
      code: 'ACTION_CONFIRMATION_REQUIRED',
      status: 428,
      details: { actionName: 'delete_record', objectName: OBJECT, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER },
    });
    expect(await readStatus(id), 'the refused delete removed the record').toBe(200);
  }, 60_000);

  it('serves the same code, status, envelope keys and confirmation member as run_action\'s real gate', async () => {
    const id = await createNote('mcp delete shape');

    const viaAction = await tool('run_action', { actionName: GATED_ACTION });
    const viaDelete = await tool('delete_record', { objectName: OBJECT, recordId: id });

    // Lit control: the runtime gate really refused the action.
    expect(viaAction.isError, viaAction.text).toBe(true);
    expect(viaAction.payload.error?.code).toBe('ACTION_CONFIRMATION_REQUIRED');
    expect(viaAction.payload.error?.details?.actionName).toBe(GATED_ACTION);

    const a = viaAction.payload.error;
    const d = viaDelete.payload.error;
    expect(d.code).toBe(a.code);
    expect(d.status).toBe(a.status);
    expect(Object.keys(d)).toEqual(Object.keys(a));
    expect(d.details.confirmationMember).toBe(a.details.confirmationMember);
    // The action is object-less, so its details carry no `objectName`; every
    // key it does carry, the delete refusal carries too, save `reason`:
    // [#33690] `run_action` hands a gated call to the person and, with no
    // pending-confirmation service, says so in `details.reason`, while a
    // delete without `confirm: true` was not asked for yet and names no reason.
    expect(a.details.reason).toBe('no_confirmation_service');
    expect(d.details).not.toHaveProperty('reason');
    expect(Object.keys(d.details)).toEqual(expect.arrayContaining(Object.keys(a.details).filter((k) => k !== 'reason')));
    expect(await readStatus(id)).toBe(200);
  }, 60_000);

  it('deletes on the retry with confirm: true', async () => {
    const id = await createNote('mcp delete confirmed');

    const deleted = await tool('delete_record', { objectName: OBJECT, recordId: id, [AI_ACTION_CONFIRMATION_MEMBER]: true });

    expect(deleted.isError, deleted.text).toBe(false);
    expect(deleted.payload).toMatchObject({ object: OBJECT, success: true });
    expect(await readStatus(id), 'the confirmed delete left the record').toBe(404);
  }, 60_000);

  it('[#48181] with no pending-confirmation service, a bulk delete and a sixth single one are refused, 0 deleted', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await createNote(`no service ${i}`));

    const bulk = await tool('delete_records', { objectName: OBJECT, recordIds: ids, [AI_ACTION_CONFIRMATION_MEMBER]: true });
    expect(bulk.payload.error).toMatchObject({
      code: 'ACTION_CONFIRMATION_REQUIRED', status: 428, details: { actionName: 'delete_records', reason: 'no_confirmation_service' },
    });
    expect(bulk.text).not.toContain('no service 0');
    for (const id of ids) expect(await readStatus(id)).toBe(200);

    // The administrator deleted one record by itself above: four more, and the next one asks.
    const answers = [];
    for (const recordId of ids) answers.push(await tool('delete_record', { objectName: OBJECT, recordId, [AI_ACTION_CONFIRMATION_MEMBER]: true }));
    expect(answers.map((a) => a.payload.error?.details.reason ?? 'deleted')).toEqual([
      'deleted', 'deleted', 'deleted', 'deleted', 'no_confirmation_service', 'no_confirmation_service',
    ]);
    expect(await readStatus(ids[5]!)).toBe(200);
  }, 120_000);

  it('control: REST DELETE /data/:object/:id takes no confirmation and deletes', async () => {
    const id = await createNote('rest delete');

    const res = await stack.apiAs(admin, 'DELETE', `/data/${OBJECT}/${id}`);

    expect(res.status, await res.clone().text()).toBeLessThan(300);
    expect(await readStatus(id)).toBe(404);
  }, 60_000);

  describe('[ADR-0151 D3 rule 3] an AI service account acting for itself', () => {
    const asAccount = () => ({ key: accountKey });
    /** The account's own note, created through the REST data door on its key. */
    const createAccountNote = async (title: string): Promise<string> => {
      const res = await stack.api(`/data/${OBJECT}`, {
        method: 'POST',
        headers: { 'x-api-key': accountKey, 'content-type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
      const id = idOf(await res.json());
      expect(id, 'the account\'s note id').toBeTruthy();
      return String(id);
    };
    const accountReadStatus = async (id: string) =>
      (await stack.api(`/data/${OBJECT}/${id}`, { headers: { 'x-api-key': accountKey } })).status;

    it.each([
      ['delete_record', (id: string) => ({ objectName: OBJECT, recordId: id, [AI_ACTION_CONFIRMATION_MEMBER]: true })],
      ['delete_records', (id: string) => ({ objectName: OBJECT, recordIds: [id], [AI_ACTION_CONFIRMATION_MEMBER]: true })],
    ] as const)('%s with confirm: true is refused 428 service_account, and its own record is intact', async (name, argsFor) => {
      const id = await createAccountNote(`account ${name}`);

      const refused = await tool(name, argsFor(id), asAccount());

      expect(refused.isError, refused.text).toBe(true);
      expect(refused.payload.error).toMatchObject({
        code: 'ACTION_CONFIRMATION_REQUIRED',
        status: 428,
        details: { actionName: name, objectName: OBJECT, reason: 'service_account' },
      });
      expect(refused.payload.preview).toBeUndefined();
      expect(await accountReadStatus(id), 'the refused delete removed the account\'s record').toBe(200);
    }, 60_000);

    it('control: the same key\'s REST DELETE is unchanged and deletes its own record', async () => {
      const id = await createAccountNote('account rest delete');

      const res = await stack.api(`/data/${OBJECT}/${id}`, { method: 'DELETE', headers: { 'x-api-key': accountKey } });

      expect(res.status, await res.clone().text()).toBeLessThan(300);
      expect(await accountReadStatus(id)).toBe(404);
    }, 60_000);
  });
});
