// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48181] A member whose only delete right is `allowDeleteOwn` is ASKED about
 * their own records, over both transports of the MCP server: `delete_records`,
 * and the single delete past the allowance. They are not refused beforehand,
 * because the grant answers for a record and never for the object. Records of
 * somebody else are left out of the question and reported, and when none of the
 * records is theirs nobody is asked.
 *
 * Real stack: SQL driver, security, recycle bin, the live `/api/v1/mcp` route
 * and an API key on the long-lived (stdio) server over an in-memory transport.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MCPServerPlugin } from '@objectstack/mcp';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { dispatchRecordDelete } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { ACTION_CONFIRMATION_SERVICE, type RecordDeleteConfirmationHandOff } from '@objectstack/spec/contracts';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

/** Everybody reads every record of it; a member deletes their own. */
const OPEN = 'dor_note';
/** A member reads and deletes their own alone. */
const PRIVATE = 'dor_private_note';
/** A member reads their own alone, and deletes none. */
const KEPT = 'dor_kept_note';
const SYS = { context: { isSystem: true } };
const note = (name: string, sharingModel: 'public_read_write' | 'private') =>
  ObjectSchema.create({ name, label: 'Note', sharingModel, fields: { name: Field.text({ label: 'Name', required: true }) } });
const edits = { allowRead: true, allowCreate: true, allowEdit: true };
const MEMBER = PermissionSetSchema.parse({
  name: 'dor_member', label: 'Member',
  objects: { [OPEN]: { ...edits, allowDeleteOwn: true }, [PRIVATE]: { ...edits, allowDeleteOwn: true }, [KEPT]: edits },
});

const handed: Array<{ handOff: RecordDeleteConfirmationHandOff; ec: any }> = [];
const service = {
  name: 'dogfood-own-delete-confirmation', version: '1.0.0',
  init: async (ctx: any) => ctx.registerService(ACTION_CONFIRMATION_SERVICE, {
    accepts: ['record_delete'],
    submit: async (handOff: RecordDeleteConfirmationHandOff, ec: any) => { handed.push({ handOff, ec }); return { pendingId: `pd_${handed.length}` }; },
  }),
};

interface Answer { isError: boolean; text: string; json: any }
type Call = (name: string, args: Record<string, unknown>) => Promise<Answer>;
const answerOf = (result: any): Answer => {
  const text = String(result?.content?.[0]?.text ?? '');
  let json: any;
  try { json = JSON.parse(text); } catch { /* a bare sentence */ }
  return { isError: result?.isError === true, text, json };
};

describe.each(['http', 'stdio'] as const)('a member who may delete only their own records is asked over MCP (%s)', (door) => {
  let stack: VerifyStack;
  let ql: any;
  let member: string;
  let colleague: string;
  let memberId: string;
  let call: Call;
  const keyBefore = process.env.OS_MCP_STDIO_API_KEY;

  const create = async (who: string, object: string, name: string): Promise<string> => {
    const made = await stack.apiAs(who, 'POST', `/data/${object}`, { name });
    const body: any = await made.json();
    expect(made.status, JSON.stringify(body)).toBeLessThan(300);
    return String(body.id ?? body.data?.id);
  };
  const exists = async (object: string, id: string) => (await ql.findOne(object, { where: { id }, ...SYS })) != null;
  const approve = async () => {
    const { handOff, ec } = handed.at(-1)!;
    const { objectName, records, permanent } = handOff;
    return dispatchRecordDelete(stack.kernel as never, { executionContext: ec, objectName, records, permanent, confirm: true });
  };
  /** The call asks a person about exactly `ids`; nothing is deleted yet. */
  const asks = async (answer: Answer, ids: string[], before: number) => {
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.json).toMatchObject({ status: 'pending_confirmation' });
    expect(handed).toHaveLength(before + 1);
    expect(handed.at(-1)!.handOff.records.map((r) => r.id).sort()).toEqual([...ids].sort());
  };

  beforeAll(async () => {
    stack = await bootStack(defineStack({
      manifest: { id: 'com.dogfood.mcp-delete-own', namespace: 'dor', version: '0.0.0', type: 'app', name: 'MCP delete own' },
      objects: [note(OPEN, 'public_read_write'), note(PRIVATE, 'private'), note(KEPT, 'private')],
    }), {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, MEMBER], fallbackPermissionSet: MEMBER.name }),
      extraPlugins: [service as never, new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    member = await stack.signUp('member@dor.test');
    colleague = await stack.signUp('colleague@dor.test');
    memberId = String((await ql.findOne('sys_user', { where: { email: 'member@dor.test' }, ...SYS })).id);

    if (door === 'http') {
      call = async (name, args) => {
        const res = await stack.raw('/api/v1/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${member}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        });
        return answerOf(((await res.json()) as any).result);
      };
      return;
    }
    const minted: any = await (await stack.apiAs(member, 'POST', '/keys', { name: 'stdio' })).json();
    process.env.OS_MCP_STDIO_API_KEY = String(minted.data?.key ?? minted.key);
    // A second server over the same kernel: the plugin's own stdio bridge, its transport in memory.
    const own = new Map<string, unknown>();
    const kernel: any = stack.kernel;
    const ctx = {
      registerService: (name: string, value: unknown) => own.set(name, value),
      getService: (name: string) => (own.has(name) ? own.get(name) : kernel.getService(name)),
      getServiceAsync: async (name: string) => (own.has(name) ? own.get(name) : kernel.getServiceAsync(name)),
      replaceService: () => undefined, getServices: () => own, hook: () => undefined, trigger: async () => undefined,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }, getKernel: () => kernel,
    };
    const plugin = new MCPServerPlugin({ autoStart: true });
    await plugin.init(ctx as never);
    const runtime: any = own.get('mcp');
    vi.spyOn(runtime, 'start').mockResolvedValue(undefined);
    await plugin.start(ctx as never);
    const waiting = new Map<number, (frame: any) => void>();
    const transport: any = {
      async start() {}, async close() { transport.onclose?.(); },
      async send(frame: any) { waiting.get(frame.id)?.(frame); waiting.delete(frame.id); },
    };
    await runtime.server.connect(transport);
    let id = 0;
    const rpc = (method: string, params: unknown) => new Promise<any>((resolve) => {
      waiting.set(++id, resolve);
      transport.onmessage({ jsonrpc: '2.0', id, method, params });
    });
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dor', version: '0.0.0' } });
    transport.onmessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
    call = async (name, args) => answerOf((await rpc('tools/call', { name, arguments: args })).result);
  }, 300_000);

  afterAll(async () => {
    if (keyBefore === undefined) delete process.env.OS_MCP_STDIO_API_KEY;
    else process.env.OS_MCP_STDIO_API_KEY = keyBefore;
    await stack?.stop();
  });

  it('delete_records asks about their own records, names the others as left out, and the approval deletes only theirs', async () => {
    const mine = [await create(member, OPEN, 'mine 1'), await create(member, OPEN, 'mine 2')];
    const theirs = await create(colleague, OPEN, 'theirs');
    const before = handed.length;

    const answer = await call('delete_records', { objectName: OPEN, where: {}, confirm: true });

    await asks(answer, mine, before);
    expect(handed.at(-1)!.handOff).toMatchObject({ more: true, matched: 3, permanent: false });
    expect(answer.json.message).toContain(theirs);
    for (const id of [...mine, theirs]) expect(await exists(OPEN, id)).toBe(true);

    expect((await approve()).status).toBe(200);
    for (const id of mine) expect(await exists(OPEN, id)).toBe(false);
    expect(await exists(OPEN, theirs)).toBe(true);
  }, 60_000);

  it('none of the records is theirs, or they may delete none: refused, and nobody is asked', async () => {
    const theirs = await create(colleague, OPEN, 'theirs 2');
    const kept = await create(member, KEPT, 'kept');
    const before = handed.length;
    for (const [objectName, id] of [[OPEN, theirs], [KEPT, kept]] as const) {
      const answer = await call('delete_records', { objectName, recordIds: [id], confirm: true });
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.json.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(await exists(objectName, id)).toBe(true);
    }
    expect(handed).toHaveLength(before);
  }, 60_000);

  it('no record to delete: the empty outcome, also for who may delete none, and a hidden id answers as a made-up one', async () => {
    const gone = await create(member, OPEN, 'gone');
    await ql.delete(OPEN, { where: { id: gone }, ...SYS });
    const hidden = await create(colleague, KEPT, 'hidden kept');
    const before = handed.length;
    const selections = [[OPEN, { where: { name: 'no such name' } }], [OPEN, { recordIds: [gone] }], [KEPT, { where: { name: 'hidden kept' } }], [KEPT, { recordIds: [hidden] }], [KEPT, { recordIds: ['made_up'] }]] as const;
    for (const [objectName, selection] of selections) {
      const answer = await call('delete_records', { objectName, ...selection, confirm: true });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.json).toMatchObject({ matched: 0, ...('recordIds' in selection ? { notFound: selection.recordIds } : {}) });
    }
    const told = async (recordId: string) => {
      const one = await call('delete_record', { objectName: KEPT, recordId, confirm: true });
      const many = await call('delete_records', { objectName: KEPT, recordIds: [recordId], confirm: true });
      return [one, many].map((a) => [a.isError, a.text.replaceAll(recordId, 'ID')]);
    };
    expect(await told(hidden)).toEqual(await told('made_up'));
    expect(handed).toHaveLength(before);
    expect(await exists(KEPT, hidden)).toBe(true);
  }, 60_000);

  it('the single delete past the allowance asks; a hidden record answers as a missing one', async () => {
    const mine: string[] = [];
    for (let i = 0; i < 6; i++) mine.push(await create(member, PRIVATE, `single ${i}`));
    const hidden = await create(colleague, PRIVATE, 'hidden');
    for (const id of mine.slice(0, 5)) {
      const answer = await call('delete_record', { objectName: PRIVATE, recordId: id, confirm: true });
      expect(answer.isError, answer.text).toBe(false);
      expect(await exists(PRIVATE, id)).toBe(false);
    }
    const before = handed.length;
    await asks(await call('delete_record', { objectName: PRIVATE, recordId: mine[5], confirm: true }), [mine[5]!], before);
    expect(handed.at(-1)!.ec.userId).toBe(memberId);
    expect(await exists(PRIVATE, mine[5]!)).toBe(true);

    const told = async (id: string) => {
      const one = await call('delete_record', { objectName: PRIVATE, recordId: id, confirm: true });
      const many = await call('delete_records', { objectName: PRIVATE, recordIds: [id], confirm: true });
      return [one, many].map((a) => [a.isError, a.text.replaceAll(id, 'ID')]);
    };
    const missing = `x${hidden.slice(1)}` === hidden ? `y${hidden.slice(1)}` : `x${hidden.slice(1)}`;
    expect(await told(hidden)).toEqual(await told(missing));
    // A hidden record beside one of theirs: named nowhere but where a missing one is.
    const mixed = async (id: string) => (await call('delete_records', { objectName: PRIVATE, recordIds: [mine[5], id], confirm: true })).text.replaceAll(id, 'ID').replace(/pd_\d+/g, 'PD');
    expect(await mixed(hidden)).toBe(await mixed(missing));
    expect(await exists(PRIVATE, hidden)).toBe(true);

    await call('delete_record', { objectName: PRIVATE, recordId: mine[5], confirm: true });
    expect((await approve()).status).toBe(200);
    expect(await exists(PRIVATE, mine[5]!)).toBe(false);
  }, 60_000);
});
