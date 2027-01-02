// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48181] `confirm: true` approves one delete: one record the recycle bin
 * keeps. Every other confirmed delete over MCP is one a person confirms: each
 * `delete_records`, a delete for good, and a single delete past
 * `SINGLE_DELETE_CONFIRMATION_WINDOW`.
 *
 * Driven against the real stdio bridge on an engine double that keeps rows with
 * versions, over both servers: the long-lived one, which asks a client that
 * advertised `elicitation`, and the per-request HTTP one, which never can and
 * hands off. The HTTP bridge's own door, the count across processes and the
 * approval leg are `packages/runtime/src/record-delete-door*.test.ts`; the live
 * route is `packages/qa/dogfood/test/mcp-delete-records.dogfood.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_ACTION_CONFIRMATION_MEMBER,
  SINGLE_DELETE_CONFIRMATION_WINDOW,
  type IActionConfirmationService,
  type IDataEngine,
  type IMetadataService,
  type RecordDeleteConfirmationHandOff,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';

import { ACTION_CONFIRMATION_ELICITATION_TIMEOUT_MS } from './action-confirmation-elicitation.js';
import { askingClient, registryWithBin, type PersonAnswer } from './delete-door.testkit.js';
import { deleteTargetFields, deleteTargets } from './delete-confirmation.js';
import type { McpDataBridge } from './mcp-http-tools.js';
import { createStdioDataBridge, type StdioDataBridgeDeps } from './stdio-data-bridge.js';
import { SingleDeleteWindow } from './stdio-delete-door.js';

const OBJECT = 'pdc_part';
/** A platform object: no recycle bin takes its records. */
const PLATFORM = 'ai_pdc_note';
const AT = '2027-01-02T03:04:05.678Z';
const LATER = '2027-01-02T04:00:00.000Z';
const text = (name: string) => ({ name, type: 'text' });
const definitionOf = (name: string) => ({
  name,
  label: 'Part',
  nameField: 'title',
  fields: {
    id: text('id'),
    title: text('title'),
    updated_at: { name: 'updated_at', type: 'datetime' },
    parent: { name: 'parent', type: 'lookup', reference: name },
  },
  enable: {},
});

type Row = Record<string, unknown>;
const confirmed = { [AI_ACTION_CONFIRMATION_MEMBER]: true };
const json = (result: { content: Array<{ text: string }> }) => JSON.parse(result.content[0]!.text);

function host(over: Partial<StdioDataBridgeDeps> = {}, principal: Partial<ExecutionContext> = { userId: 'u1' }) {
  const rows = new Map<string, Row>();
  const seed = (...ids: string[]) => ids.forEach((id) => rows.set(id, { id, title: `Part ${id}`, updated_at: AT }));
  const engine = {
    registry: registryWithBin as { getObject(name: string): unknown },
    find: vi.fn(async (_o: string, query?: any) => {
      const where = (query?.where ?? {}) as Record<string, any>;
      const hit = [...rows.values()].filter((r) => where.id === undefined || (where.id?.$in ? where.id.$in.includes(r.id) : where.id === r.id));
      const cut = typeof query?.limit === 'number' ? hit.slice(0, query.limit) : hit;
      return Array.isArray(query?.fields) ? cut.map((r) => Object.fromEntries(query.fields.map((f: string) => [f, r[f]]))) : cut;
    }),
    aggregate: vi.fn(async (_o: string, query: any) => [{ [query.aggregations[0].alias]: rows.size }]),
    delete: vi.fn(async (_o: string, options?: any) => {
      assertEngineDeleteDispatch(options);
      const row = rows.get(options.where.id);
      if (row?.locked) throw Object.assign(new Error('This part is locked.'), { code: 'RECORD_LOCKED', status: 409 });
      if (options.expect && options.expect.updated_at !== row?.updated_at) throw Object.assign(new Error('moved'), { code: 'CONCURRENT_UPDATE', status: 409, precondition: 'changed' });
      return rows.delete(options.where.id);
    }),
  };
  const bridge = createStdioDataBridge({
    engine: engine as unknown as IDataEngine,
    metadataService: {
      listObjects: async () => [definitionOf(OBJECT), definitionOf(PLATFORM)],
      getObject: async (name: string) => definitionOf(name),
    } as unknown as IMetadataService,
    resolvePrincipal: async () => principal as ExecutionContext,
    ...over,
  });
  return { rows, seed, engine, bridge };
}

/** One call on the long-lived server: the answer, and what the person was asked. */
async function ask(bridge: McpDataBridge, answer: PersonAnswer | undefined, name: string, args: Record<string, unknown>, scopes?: string[]) {
  const client = await askingClient(bridge, answer, scopes);
  try {
    return { result: await client.call(name, args), questions: client.questions };
  } finally {
    await client.close();
  }
}

/** A pending-confirmation service that records what it is handed. */
function service(accepts?: IActionConfirmationService['accepts']) {
  const handed: RecordDeleteConfirmationHandOff[] = [];
  return {
    handed,
    confirmationService: () => ({
      ...(accepts ? { accepts } : {}),
      submit: async (handOff: unknown) => { handed.push(handOff as RecordDeleteConfirmationHandOff); return { pendingId: 'pending_1' }; },
    }) as unknown as IActionConfirmationService,
  };
}

const refusal = (result: { content: Array<{ text: string }>; isError?: boolean }) => {
  expect(result.isError).toBe(true);
  return json(result).error as { code: string; status: number; message: string; details: Record<string, unknown> };
};

describe('[#48181] delete_records: confirm: true asks for the delete, and a person confirms it', () => {
  let h: ReturnType<typeof host>;
  const args = { objectName: OBJECT, recordIds: ['a', 'b', 'c'], ...confirmed };
  beforeEach(() => { h = host(); h.seed('a', 'b', 'c', 'd'); });

  it('accept deletes exactly the listed records, at the versions the person was shown', async () => {
    const { result, questions } = await ask(h.bridge, 'accept', 'delete_records', args);
    expect(json(result)).toMatchObject({ deleted: 3, attempted: 3, remaining: 0 });
    expect([...h.rows.keys()]).toEqual(['d']);
    expect(h.engine.delete.mock.calls.map(([, o]) => [o.where.id, o.expect])).toEqual(['a', 'b', 'c'].map((id) => [id, { updated_at: AT }]));
    expect(questions).toHaveLength(1);
    for (const line of [`Object: ${OBJECT}`, 'Records: 3', 'Kept in the recycle bin.', 'Record id: a', 'Record title: Part a']) expect(questions[0]!.split('\n')).toContain(line);
  });

  it.each([['decline', 'declined'], ['cancel', 'cancelled']] as const)('%s deletes none, and is not handed to the app', async (answer, reason) => {
    const svc = service(['record_delete']);
    h = host(svc); h.seed('a', 'b', 'c');
    const error = refusal((await ask(h.bridge, answer, 'delete_records', args)).result);
    expect([error.code, error.status, error.details.reason, error.details.actionName]).toEqual(['ACTION_CONFIRMATION_REQUIRED', 428, reason, 'delete_records']);
    expect(h.engine.delete).not.toHaveBeenCalled();
    expect(svc.handed).toEqual([]);
  });

  it('no answer in time deletes none, and a later answer deletes nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let answerLate!: () => void;
      const late = new Promise<{ action: 'accept' }>((resolve) => { answerLate = () => resolve({ action: 'accept' }); });
      const client = await askingClient(h.bridge, () => late);
      const call = client.call('delete_records', args, { timeout: 2 * ACTION_CONFIRMATION_ELICITATION_TIMEOUT_MS });
      await vi.waitFor(() => expect(client.questions).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(ACTION_CONFIRMATION_ELICITATION_TIMEOUT_MS);
      expect(refusal(await call).details.reason).toBe('timed_out');
      answerLate();
      await vi.advanceTimersByTimeAsync(10);
      expect(h.engine.delete).not.toHaveBeenCalled();
      await client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('with no service and a client that cannot be asked: refused, 0 deleted, and the answer says why', async () => {
    for (const where of [{ recordIds: ['a', 'b'] }, { where: {} }]) {
      const error = refusal((await ask(h.bridge, undefined, 'delete_records', { objectName: OBJECT, ...where, ...confirmed })).result);
      expect(error.details.reason).toBe('no_confirmation_service');
      expect(error.message).toContain('no pending-confirmation service');
      expect(error.message).toContain('elicitation capability');
    }
    expect(h.engine.delete).not.toHaveBeenCalled();
  });

  it('a host service from before deletes (no `accepts`) is never handed one', async () => {
    const old = service();
    h = host(old); h.seed('a', 'b', 'c');
    const error = refusal((await ask(h.bridge, undefined, 'delete_records', args)).result);
    expect(error.details.reason).toBe('no_confirmation_service');
    expect(error.message).toContain('does not take deletes');
    expect([old.handed, h.rows.size]).toEqual([[], 3]);
  });

  it('a service that takes deletes is handed the exact records, and the answer says a person was asked', async () => {
    const svc = service(['record_delete']);
    h = host(svc); h.seed('a', 'b', 'c');
    const { result } = await ask(h.bridge, undefined, 'delete_records', args);
    expect(result.isError).toBeFalsy();
    expect(json(result)).toMatchObject({ status: 'pending_confirmation', pendingId: 'pending_1', actionName: 'delete_records', objectName: OBJECT });
    expect(json(result).message).toContain('3 records');
    // The names are for the person who decides: never in what the model reads.
    expect(result.content[0]!.text).not.toContain('Part a');
    expect(svc.handed).toEqual([{
      kind: 'record_delete', toolName: 'delete_records', objectName: OBJECT, permanent: false, door: 'mcp',
      records: ['a', 'b', 'c'].map((id) => ({ id, version: AT, name: `Part ${id}` })),
    }]);
    expect(h.rows.size).toBe(3);
  });

  it('a record edited while the person decides stays, and is answered as changed', async () => {
    const { result } = await ask(h.bridge, async () => { h.rows.get('b')!.updated_at = LATER; h.rows.get('c')!.locked = true; return { action: 'accept' }; }, 'delete_records', args);
    expect(json(result)).toMatchObject({ deleted: 1, changed: ['b'], refused: 1, refusals: [{ code: 'RECORD_LOCKED', recordIds: ['c'] }], remaining: 2 });
    expect([...h.rows.keys()]).toEqual(['b', 'c', 'd']);
  });

  it('a row whose stored version the statement cannot compare, and nobody moved, is deleted once it reads the same again', async () => {
    const inner = h.engine.delete.getMockImplementation()!;
    h.engine.delete.mockImplementation(async (o: string, options?: any) => {
      if (options.where.id === 'a' && options.expect) throw Object.assign(new Error('moved'), { code: 'CONCURRENT_UPDATE', status: 409, precondition: 'changed' });
      return inner(o, options);
    });
    const { result } = await ask(h.bridge, 'accept', 'delete_records', args);
    expect(json(result)).toMatchObject({ deleted: 3, refused: 0 });
    expect(json(result)).not.toHaveProperty('changed');
  });

  it('a caller who may delete only some of the records is asked about those, and told of the others', async () => {
    const explain = vi.fn(async (q: any) => ({ allowed: false, records: q.recordIds?.map((id: string) => ({ recordId: id, visible: id !== 'b' })) }));
    h = host({ security: () => ({ explain }) as any }); h.seed('a', 'b', 'c');
    const { result, questions } = await ask(h.bridge, 'accept', 'delete_records', args);
    expect(questions).toHaveLength(1);
    expect(questions[0]).not.toMatch(/Record id: b$/m);
    expect(json(result)).toMatchObject({ matched: 3, attempted: 2, deleted: 2, refused: 1, refusals: [{ code: 'PERMISSION_DENIED', status: 403, recordIds: ['b'] }], remaining: 1 });
    expect([...h.rows.keys()]).toEqual(['b']);
    // Object first, then one question for the set.
    expect(explain.mock.calls.map(([q]) => q.recordIds)).toEqual([undefined, ['a', 'b', 'c']]);
  });

  it('kept when asked, permanent when accepted: nothing is deleted', async () => {
    const { result } = await ask(h.bridge, async () => { h.engine.registry = { getObject: () => undefined }; return { action: 'accept' }; }, 'delete_records', args);
    expect(refusal(result)).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(h.rows.size).toBe(4);
  });

  it('a selection that matches nothing asks nobody; a caller who may not delete is refused before anyone is asked', async () => {
    const none = await ask(h.bridge, 'accept', 'delete_records', { objectName: OBJECT, recordIds: ['gone'], ...confirmed });
    expect(json(none.result)).toMatchObject({ deleted: 0, notFound: ['gone'] });
    expect(none.questions).toEqual([]);

    const explain = vi.fn(async () => ({ allowed: false }));
    h = host({ security: () => ({ explain }) as any }); h.seed('a', 'b', 'c');
    const denied = await ask(h.bridge, 'accept', 'delete_records', args);
    expect(refusal(denied.result)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(denied.questions).toEqual([]);
    expect(explain.mock.calls[0]![0 as never]).toEqual({ object: OBJECT, operation: 'delete' });
  });

  it('a record that refers to another listed one is deleted first, with references to a list too', () => {
    const plan = deleteTargetFields(definitionOf(OBJECT), OBJECT);
    expect(plan).toEqual({ fields: ['id', 'updated_at', 'title', 'parent'], titleField: 'title', selfReferences: ['parent'] });
    // A reference to another object orders nothing, and is not read.
    const def = definitionOf(OBJECT);
    expect(deleteTargetFields({ ...def, fields: { ...def.fields, maker: { name: 'maker', type: 'lookup', reference: 'maker' } } }, OBJECT)).toEqual(plan);
    const order = (rows: Record<string, unknown>) =>
      deleteTargets(Object.keys(rows), new Map(Object.entries(rows).map(([id, parent]) => [id, { id, parent }])), plan).map((r) => r.id);
    expect(order({ root: null, child: 'root', leaf: ['child', 'outside'] })).toEqual(['leaf', 'child', 'root']);
    // A cycle still names every record once.
    expect(order({ x: 'y', y: 'x' }).sort()).toEqual(['x', 'y']);
  });

  it('a title or version the caller may not read is left out: the id alone names the record', () => {
    const def = definitionOf(OBJECT);
    const { title: _t, updated_at: _u, ...fields } = def.fields;
    const plan = deleteTargetFields({ ...def, fields }, OBJECT);
    expect(plan.fields).toEqual(['id', 'parent']);
    expect(deleteTargets(['a'], new Map([['a', { id: 'a', title: 'Secret', updated_at: '***' }]]), plan)).toEqual([{ id: 'a' }]);
  });

  it('at most ten records are named, and the question says how many more there are', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `r${String(i).padStart(2, '0')}`);
    h.rows.clear(); h.seed(...ids);
    const { questions } = await ask(h.bridge, 'decline', 'delete_records', { objectName: OBJECT, where: {}, ...confirmed });
    expect(questions[0]!.match(/^Record id: /gm)).toHaveLength(10);
    expect(questions[0]).toContain('And 2 more.');
  });
});

describe('[#48181] delete_record: one record the bin keeps runs; for good, or past the allowance, a person confirms', () => {
  const one = (id: string, objectName = OBJECT) => ({ objectName, recordId: id, ...confirmed });

  it('a record the bin keeps is deleted at once, and nobody is asked', async () => {
    const h = host(); h.seed('a');
    const { result, questions } = await ask(h.bridge, 'decline', 'delete_record', one('a'));
    expect(json(result)).toMatchObject({ id: 'a', success: true });
    expect([questions, h.rows.size]).toEqual([[], 0]);
  });

  it('a record the bin does not keep asks first: platform object, and a host with no bin', async () => {
    const h = host(); h.seed('a', 'b');
    const declined = await ask(h.bridge, 'decline', 'delete_record', one('a', PLATFORM));
    expect(refusal(declined.result).details.reason).toBe('declined');
    expect(declined.questions[0]).toContain('Deleted for good');
    expect(h.rows.size).toBe(2);
    expect(json((await ask(h.bridge, 'accept', 'delete_record', one('a', PLATFORM))).result)).toMatchObject({ success: true });
    h.engine.registry = { getObject: () => undefined };
    expect(refusal((await ask(h.bridge, undefined, 'delete_record', one('b'))).result).details.reason).toBe('no_confirmation_service');
    expect([...h.rows.keys()]).toEqual(['b']);
  });

  it('a record that is not there answers 404 and asks nobody; one edited meanwhile is the data door\'s conflict', async () => {
    const h = host(); h.seed('a');
    const gone = await ask(h.bridge, 'accept', 'delete_record', one('gone', PLATFORM));
    expect(refusal(gone.result)).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    expect(gone.questions).toEqual([]);
    const moved = await ask(h.bridge, async () => { h.rows.get('a')!.updated_at = LATER; return { action: 'accept' }; }, 'delete_record', one('a', PLATFORM));
    expect(refusal(moved.result)).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
    expect(h.rows.size).toBe(1);
  });

  it('the sixth single delete in ten minutes asks; a refused one gives its turn back', async () => {
    const h = host(); h.seed('a', 'b', 'c', 'd', 'e', 'f', 'locked'); h.rows.get('locked')!.locked = true;
    const client = await askingClient(h.bridge, 'decline');
    try {
      expect(refusal(await client.call('delete_record', one('locked'))).code).toBe('RECORD_LOCKED');
      for (const id of ['a', 'b', 'c', 'd', 'e']) expect((await client.call('delete_record', one(id))).isError).toBeFalsy();
      expect(client.questions).toEqual([]);
      const sixth = refusal(await client.call('delete_record', one('f')));
      expect(sixth.details.reason).toBe('declined');
      expect(sixth.message).toContain('delete_records');
      expect(client.questions).toHaveLength(1);
      expect([...h.rows.keys()]).toEqual(['f', 'locked']);
    } finally {
      await client.close();
    }
  });

  it('six at once: five run and one asks', async () => {
    const h = host(); h.seed('a', 'b', 'c', 'd', 'e', 'f');
    const client = await askingClient(h.bridge, 'decline');
    try {
      const answers = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => client.call('delete_record', one(id))));
      expect(answers.filter((a) => a.isError)).toHaveLength(1);
      expect([client.questions.length, h.rows.size]).toEqual([1, 1]);
    } finally {
      await client.close();
    }
  });

  it('the allowance is per person, and a turn comes back after exactly the window', () => {
    let now = 0;
    const window = new SingleDeleteWindow(() => now);
    for (let i = 0; i < SINGLE_DELETE_CONFIRMATION_WINDOW.deletes; i++) expect(window.take('u1')).toBeDefined();
    expect(window.take('u2')).toBeDefined();
    now = SINGLE_DELETE_CONFIRMATION_WINDOW.minutes * 60_000 - 1;
    expect(window.take('u1')).toBeUndefined();
    now += 1;
    expect(window.take('u1')).toBeDefined();
  });

  it('a token without data:read deletes by id, and is shown no title', async () => {
    const h = host(); h.seed('a');
    const { questions } = await ask(h.bridge, 'decline', 'delete_record', one('a', PLATFORM), ['data:write']);
    expect(questions[0]).toContain('Record id: a');
    expect(questions[0]).not.toContain('Part a');
  });

  it('an agent a person delegated asks that person; an AI service account is refused and nobody is asked', async () => {
    const agent = host({}, { userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' } } as any); agent.seed('a');
    expect((await ask(agent.bridge, 'decline', 'delete_record', one('a', PLATFORM))).questions).toHaveLength(1);
    const account = host({}, { userId: 'bot', principalKind: 'agent' } as any); account.seed('a');
    const answer = await ask(account.bridge, 'accept', 'delete_record', one('a', PLATFORM));
    expect(refusal(answer.result).details.reason).toBe('service_account');
    expect([answer.questions, account.rows.size]).toEqual([[], 1]);
  });

  it('a bridge that says nothing about the bin counts every delete as permanent', async () => {
    const h = host(); h.seed('a');
    const { deleteDoor: _omitted, ...bare } = h.bridge;
    expect((await ask(bare as McpDataBridge, 'decline', 'delete_record', one('a'))).questions[0]).toContain('Deleted for good');
    expect(h.rows.size).toBe(1);
  });
});
