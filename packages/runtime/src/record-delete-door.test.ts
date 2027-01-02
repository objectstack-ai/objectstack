// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48181] The host's halves of a record delete a person confirms: what the
 * HTTP `/mcp` bridge tells the delete tools (`mcpDeleteDoor`) and the approval
 * (`dispatchRecordDelete`). The live stack, with the real protocol, security
 * and recycle bin, is `packages/qa/dogfood/test/mcp-delete-records.dogfood.test.ts`;
 * here are the answers that stack does not give.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { InProcessCounterStore, type CounterStore } from '@objectstack/plugin-auth/rate-limit-storage';
import { ACTION_CONFIRMATION_SERVICE, SINGLE_DELETE_CONFIRMATION_WINDOW } from '@objectstack/spec/contracts';
import { RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import { buildMcpBridge } from './domains/mcp.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { dispatchRecordDelete } from './record-delete-door.js';
import { takeSingleDelete } from './security/single-delete-window.js';

const OBJECT = 'rdd_part';
const PERSON = { userId: 'u_ada', tenantId: 'org_1', principalKind: 'human', positions: [], permissions: [] };
const coded = (code: string, status: number, message = code, extra: object = {}) => Object.assign(new Error(message), { code, status, ...extra });

function harness(over: { services?: Record<string, unknown>; bin?: boolean } = {}) {
  const state = { bin: over.bin ?? true };
  const deleteData = vi.fn(async (req: any): Promise<unknown> => ({ object: req.object, id: req.id, success: true, recycleBinEntryId: `bin_${req.id}` }));
  const engine = { registry: { getObject: (name: string) => (name === RECYCLE_BIN_OBJECT && state.bin ? { name } : undefined) }, executeAction: vi.fn() };
  const services: Record<string, unknown> = { protocol: { deleteData }, objectql: engine, ...over.services };
  const getService = (name: string) => services[name];
  const kernel: any = { getService, getServiceAsync: async (name: string) => services[name], context: { getService } };
  const bridgeAs = (ec: object = PERSON): any => buildMcpBridge((new HttpDispatcher(kernel) as any).domainDeps, {
    request: { method: 'POST', url: '/api/v1/mcp', headers: {} }, kernel, executionContext: ec, environmentId: 'env_1',
  } as any);
  const approve = async (records: unknown[], rest: object = {}) => {
    const answer = await dispatchRecordDelete(kernel, { executionContext: PERSON, objectName: OBJECT, records, permanent: false, confirm: true, ...rest } as never);
    const body = answer.body as any;
    return { status: answer.status, error: body.error, outcome: body.data ?? body.error?.details };
  };
  return { state, services, deleteData, bridgeAs, approve };
}

describe('[#48181] dispatchRecordDelete: what an approval answers', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => { h = harness(); });
  const refuse = (by: Record<string, unknown>) => h.deleteData.mockImplementation(async (req: any) => {
    if (by[req.id]) throw by[req.id];
    return { object: req.object, id: req.id, success: true };
  });

  it('deletes each record in order, as the person, at the version they were shown', async () => {
    const { status, outcome } = await h.approve([{ id: 'b', version: '2027-01-02T00:00:00.000Z', name: 'ignored' }, { id: 'a' }]);
    expect(status).toBe(200);
    expect(outcome).toEqual({ objectName: OBJECT, deleted: 2, records: [{ id: 'b', status: 'deleted', recycleBinEntryId: 'bin_b' }, { id: 'a', status: 'deleted', recycleBinEntryId: 'bin_a' }] });
    expect(h.deleteData.mock.calls.map(([r]) => [r.id, r.expectedVersion, r.context.userId])).toEqual([['b', '2027-01-02T00:00:00.000Z', 'u_ada'], ['a', undefined, 'u_ada']]);
  });

  it('kept when asked, permanent now: nothing is deleted', async () => {
    h.state.bin = false;
    const { status, error } = await h.approve([{ id: 'a' }]);
    expect([status, error.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    expect(h.deleteData).not.toHaveBeenCalled();
    // Told that it is for good, the person approved exactly that.
    expect((await h.approve([{ id: 'a' }], { permanent: true })).status).toBe(200);
  });

  it('a fault ends the walk; with nothing deleted it is the answer, its text withheld', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    refuse({ b: new Error('socket to db-7 hung up') });
    const some = await h.approve([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    expect([some.status, some.outcome.records.map((r: any) => r.status)]).toEqual([200, ['deleted', 'failed', 'not_attempted']]);
    const none = await h.approve([{ id: 'b' }, { id: 'c' }]);
    log.mockRestore();
    expect(none.status).toBe(500);
    expect(JSON.stringify([some, none])).not.toContain('db-7');
  });

  it('nothing deleted for one reason answers that reason; for several, a conflict with each in the details', async () => {
    const conflict = coded('CONCURRENT_UPDATE', 409, 'moved', { currentVersion: 'later' });
    // A rule of the package's own under the same code is its refusal, not an edit.
    const rule = coded('CONCURRENT_UPDATE', 409, 'The month is closing.');
    refuse({ gone: coded('RECORD_NOT_FOUND', 404), locked: coded('RECORD_LOCKED', 409, 'Locked.'), moved: conflict, rule });
    const one = async (id: string) => { const a = await h.approve([{ id }]); return [a.status, a.error.code, a.outcome.records[0].status]; };
    expect(await one('gone')).toEqual([404, 'RECORD_NOT_FOUND', 'not_found']);
    expect(await one('locked')).toEqual([409, 'RECORD_LOCKED', 'refused']);
    expect(await one('moved')).toEqual([409, 'CONCURRENT_UPDATE', 'changed']);
    expect(await one('rule')).toEqual([409, 'CONCURRENT_UPDATE', 'refused']);
    const mixed = await h.approve([{ id: 'gone' }, { id: 'locked' }]);
    expect([mixed.status, mixed.error.code, mixed.outcome.deleted]).toEqual([409, 'RESOURCE_CONFLICT', 0]);
  });

  it.each([
    ['no records', { records: [] }], ['a record without an id', { records: [{}] }],
    ['no object', { objectName: '' }], ['no word on whether it is for good', { permanent: undefined }],
  ])('refuses %s 400, and deletes nothing', async (_label, rest) => {
    expect((await h.approve([{ id: 'a' }], rest)).status).toBe(400);
    expect(h.deleteData).not.toHaveBeenCalled();
  });

  it('refuses a system context: no permission would bind it', async () => {
    expect((await h.approve([{ id: 'a' }], { executionContext: { userId: 'u_ada', isSystem: true } })).status).toBe(403);
    expect(h.deleteData).not.toHaveBeenCalled();
  });
});

describe('[#48181] the HTTP bridge\'s delete door', () => {
  const handOff = { kind: 'record_delete', toolName: 'delete_records', objectName: OBJECT, records: [{ id: 'a' }], permanent: false, door: 'mcp' };

  it('says what the recycle bin keeps: a business record with a bin, never a platform one', async () => {
    const h = harness();
    const { deleteDoor } = h.bridgeAs();
    expect([await deleteDoor.permanent(OBJECT), await deleteDoor.permanent('ai_rdd_note')]).toEqual([false, true]);
    h.state.bin = false;
    expect(await deleteDoor.permanent(OBJECT)).toBe(true);
  });

  it('hands off as the caller, only to a service that takes deletes', async () => {
    const submit = vi.fn(async () => ({ pendingId: 'pd_1' }));
    const door = (service?: object) => harness({ services: service ? { [ACTION_CONFIRMATION_SERVICE]: service } : {} }).bridgeAs().deleteDoor;
    expect(await door().submit(handOff)).toEqual({ unavailable: 'none' });
    expect(await door({ submit }).submit(handOff)).toEqual({ unavailable: 'not_accepted' });
    expect(submit).not.toHaveBeenCalled();
    expect(await door({ submit, accepts: ['record_delete'] }).submit(handOff)).toEqual({ pendingId: 'pd_1' });
    expect(submit).toHaveBeenCalledWith(handOff, expect.objectContaining({ userId: 'u_ada' }));
  });

  it('admits who may delete, and reads a denial or a failing check as 403', async () => {
    const admit = (explain: (q: any) => Promise<unknown>, ids: string[] = ['a', 'b']) =>
      harness({ services: { security: { explain } } }).bridgeAs().deleteDoor.admit(OBJECT, ids);
    const denied = { code: 'PERMISSION_DENIED', status: 403 };
    await expect(admit(async () => ({ allowed: true }))).resolves.toEqual({ recordIds: ['a', 'b'] });
    await expect(admit(async () => ({ allowed: false }))).rejects.toMatchObject(denied);
    await expect(admit(async () => { throw new Error('down'); })).rejects.toMatchObject(denied);
    // No record to ask about is no refusal, whatever the caller may delete.
    await expect(admit(async () => ({ allowed: false }), [])).resolves.toEqual({ recordIds: [] });

    // `allowDeleteOwn`: the object says no, and a record may say yes. One question for the set.
    const set = vi.fn(async (q: any) => ({ allowed: false, records: q.recordIds?.map((recordId: string) => ({ recordId, visible: recordId === 'b' })) }));
    await expect(admit(set)).resolves.toEqual({ recordIds: ['b'], refusal: expect.objectContaining(denied) });
    expect(set.mock.calls.map(([q]) => q.recordIds)).toEqual([undefined, ['a', 'b']]);
    await expect(admit(set, ['a'])).rejects.toMatchObject(denied);
    // A service that answers no set is asked about each record.
    await expect(admit(async (q) => ({ allowed: false, ...(q.recordId ? { record: { visible: true } } : {}) }))).resolves.toEqual({ recordIds: ['a', 'b'] });
  });

  it('counts in the kernel\'s cache across bridges, per person, an agent for the person it acts for', async () => {
    const cache = new InProcessCounterStore();
    const h = harness({ services: { cache } });
    const agent = { ...PERSON, userId: 'agent_1', principalKind: 'agent', onBehalfOf: { userId: 'u_ada', principalKind: 'human' } };
    for (let i = 0; i < SINGLE_DELETE_CONFIRMATION_WINDOW.deletes; i++) expect(await h.bridgeAs(i % 2 ? PERSON : agent).deleteDoor.takeSingleDelete()).toBeDefined();
    expect(await h.bridgeAs().deleteDoor.takeSingleDelete()).toBeUndefined();
    // Another server process on the same cache.
    expect(await harness({ services: { cache } }).bridgeAs().deleteDoor.takeSingleDelete()).toBeUndefined();
    expect(await h.bridgeAs({ ...PERSON, userId: 'u_bob' }).deleteDoor.takeSingleDelete()).toBeDefined();
  });
});

describe('[#48181] the single-delete window', () => {
  const minutes = SINGLE_DELETE_CONFIRMATION_WINDOW.minutes * 60_000;
  /** A store that keeps what it was handed, and hands it back as Redis would: as text. */
  const textStore = () => {
    const kept = new Map<string, unknown>();
    return { kept, get: async (key: string) => kept.get(key), set: async (key: string, value: unknown) => { kept.set(key, String(value)); } } as unknown as CounterStore & { kept: Map<string, unknown> };
  };

  it('slides: each delete leaves the count ten minutes after it, not all at once', async () => {
    const store = textStore();
    let now = 1_000;
    const take = () => takeSingleDelete(async () => store, 'k', undefined, () => now);
    for (let i = 0; i < 5; i++) { expect(await take()).toBeDefined(); now += 1_000; }
    now = 1_000 + minutes - 1;
    expect(await take()).toBeUndefined();
    now += 1;
    expect(await take()).toBeDefined();
    expect(await take()).toBeUndefined();
  });

  it('a delete that did not happen gives its turn back, and only its own', async () => {
    const store = textStore();
    const take = () => takeSingleDelete(async () => store, 'k', undefined, () => 1_000);
    const turns = await Promise.all(Array.from({ length: 6 }, take));
    expect(turns.filter(Boolean)).toHaveLength(5);
    await turns[0]!();
    expect(JSON.parse(String(store.kept.get('k')))).toHaveLength(4);
    expect(await take()).toBeDefined();
  });

  it('a count that cannot be read asks the person, and says so in the log', async () => {
    const warn = vi.fn();
    const broken = { get: async () => { throw new Error('cache down'); }, set: async () => {} } as unknown as CounterStore;
    expect(await takeSingleDelete(async () => broken, 'k', { warn })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
