// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#30891] The MCP `delete_records` tool, end to end on a booted stack: the
// live `/api/v1/mcp` transport, the runtime's real data bridge, the real
// engine and a package's real locking rule, for an ADMINISTRATOR caller.
//
// ## What this file pins that the package's own pins cannot
//
// `packages/mcp/src/mcp-delete-records.test.ts` drives the tool on an engine
// double. Here the rule that refuses a row is a real `beforeDelete` hook,
// written the way a package writes one: HotCRM's
// `opportunity_line_item_freeze` refuses a USER's change of a closed deal's
// line with `RECORD_LOCKED` / 409 and lets a write with no acting user (a
// seed, a migration) through. So the lock refuses whoever calls as a user,
// administrators included, and only a delete that stopped running as the
// caller could get past it. The maintainer's ruling on the card is that no
// caller bypasses such a rule (「不绕过」); the admin pin below is that ruling's
// executable form.
//
//   • preview: an unconfirmed call answers the count and a sample, and the
//     records are all still readable over REST afterwards;
//   • asked ([#48181]): `confirm: true` deletes nothing over HTTP. The call is
//     handed to the host's pending-confirmation service with the exact records,
//     and the approval is `dispatchRecordDelete` (`@objectstack/runtime`) as the
//     person, which the host double below calls;
//   • approved: the unlocked rows are deleted, the locked rows are answered
//     `refused` (code, the hook's own sentence) and stay; a record edited or
//     deleted while the person decided is answered `changed` / `not_found`;
//   • control: REST `DELETE /data/:object/:id` refuses the same admin on a
//     locked row, so the tool answers what the platform's other door answers;
//   • the cap: 203 matching rows, one call hands off 200 and says more match,
//     the next hands off the 3 (the count is the runtime's real aggregate), on
//     a host whose maximum page size IS the cap, so a read one row past it is
//     refused; and a host whose page size is under the cap runs at that size;
//   • a rule's refusal vs a fault: a sandboxed hook body's refusal (no code)
//     is answered as REST answers it, `HOOK_ABORTED`, and the walk goes on;
//     a code hook's bare `throw new Error` is REST's `500`, a fault, and ends
//     the walk at that row, the rest `not_attempted`.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { MCPServerPlugin } from '@objectstack/mcp';
import { dispatchRecordDelete } from '@objectstack/runtime';
import { ACTION_CONFIRMATION_SERVICE, AI_ACTION_CONFIRMATION_MEMBER, type RecordDeleteConfirmationHandOff } from '@objectstack/spec/contracts';

const LOCKED = 'dlr_close_task';
const BULK = 'dlr_bulk_row';
const GUARDED = 'dlr_guarded_row';
const LOCK_SENTENCE = 'This task belongs to a closed period, so it can no longer be deleted.';
const APPROVED_SENTENCE = 'This row is approved, so it can no longer be deleted.';
const FAULT_SENTENCE = 'dlr ledger store went away mid-write';

const CloseTask = ObjectSchema.create({
  name: LOCKED,
  label: 'Close task',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    batch: Field.text({ label: 'Batch' }),
    period_closed: Field.boolean({ label: 'Period closed' }),
  },
});

const BulkRow = ObjectSchema.create({
  name: BULK,
  label: 'Bulk row',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    batch: Field.text({ label: 'Batch' }),
  },
});

const GuardedRow = ObjectSchema.create({
  name: GUARDED,
  label: 'Guarded row',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    approved: Field.boolean({ label: 'Approved' }),
    broken: Field.boolean({ label: 'Broken' }),
  },
});

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.mcp-delete-records',
    namespace: 'dlr',
    version: '0.0.0',
    type: 'app',
    name: 'MCP delete_records fixture',
    description: 'A package locking rule that refuses a user delete of a closed-period row, for #30891.',
  },
  objects: [CloseTask, BulkRow, GuardedRow],
  hooks: [
    {
      // A package's locking rule, in HotCRM's shape: a USER's delete of a
      // closed-period row is refused; a write with no acting user passes.
      name: 'dlr_close_period_lock',
      object: LOCKED,
      events: ['beforeDelete'],
      handler: async (ctx: any) => {
        if (!ctx.user?.id) return;
        if (ctx.previous?.period_closed !== true) return;
        throw Object.assign(new Error(LOCK_SENTENCE), { code: 'RECORD_LOCKED', status: 409 });
      },
    },
    {
      // A package's rule written as a sandboxed body: its refusal declares no code.
      name: 'dlr_approved_guard',
      object: GUARDED,
      events: ['beforeDelete'],
      body: {
        language: 'js',
        source: `if (ctx.previous && ctx.previous.approved === true) throw new Error(${JSON.stringify(APPROVED_SENTENCE)});`,
      },
    },
    {
      // A code hook that crashes on one row: not a rule's verdict, a fault.
      name: 'dlr_broken_store',
      object: GUARDED,
      events: ['beforeDelete'],
      handler: async (ctx: any) => {
        if (ctx.previous?.broken === true) throw new Error(FAULT_SENTENCE);
      },
    },
  ],
});

/** The host's pending-confirmation service: records each delete it is handed, and whose call it was. */
const items: Array<{ handOff: RecordDeleteConfirmationHandOff; ec: any }> = [];
const confirmationServicePlugin = {
  name: 'dogfood-delete-confirmation-service',
  version: '1.0.0',
  init: async (ctx: any) => {
    ctx.registerService(ACTION_CONFIRMATION_SERVICE, {
      accepts: ['record_delete'],
      submit: async (handOff: RecordDeleteConfirmationHandOff, ec: any) => {
        items.push({ handOff, ec });
        return { pendingId: `pd_${items.length}` };
      },
    });
  },
};

const idOf = (b: any) => b?.id ?? b?.record?.id ?? b?.data?.id;

/** Run `body` with the deployment's read window set (read per request by the data door), then restore it. */
async function withReadWindow<T>(vars: Record<string, string>, body: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await body();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('MCP delete_records on a real stack: preview, grouped refusals, an admin under a locking rule, the cap (#30891)', () => {
  let stack: VerifyStack;
  let admin: string;

  /** One `tools/call` over the live MCP transport; the tool's text content, parsed. */
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${admin}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    expect(res.status).toBe(200);
    const rpc: any = await res.json();
    expect(rpc.error, JSON.stringify(rpc.error)).toBeUndefined();
    const text = String(rpc.result?.content?.[0]?.text ?? '');
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
    return { isError: rpc.result?.isError === true, payload, text };
  };

  const create = async (object: string, data: Record<string, unknown>): Promise<string> => {
    const res = await stack.apiAs(admin, 'POST', `/data/${object}`, data);
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const id = idOf(await res.json());
    expect(id, 'created record id').toBeTruthy();
    return String(id);
  };
  const readStatus = async (object: string, id: string) => (await stack.apiAs(admin, 'GET', `/data/${object}/${id}`)).status;

  /** A `delete_records` with `confirm: true`: a person is asked, and nothing is deleted. The item they are shown. */
  const asked = async (objectName: string, selection: Record<string, unknown>) => {
    const answer = await tool('delete_records', { objectName, ...selection, [AI_ACTION_CONFIRMATION_MEMBER]: true });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.payload).toMatchObject({ status: 'pending_confirmation', pendingId: `pd_${items.length}`, actionName: 'delete_records', objectName });
    return items.at(-1)!;
  };
  /** The person approves the item in the app: what the host's service then runs. */
  const approve = async ({ handOff, ec }: (typeof items)[number]) => {
    const answer = await dispatchRecordDelete(stack.kernel as never, {
      executionContext: ec, objectName: handOff.objectName, records: handOff.records, permanent: handOff.permanent, confirm: true,
    });
    const body: any = answer.body;
    return { status: answer.status, outcome: body.data ?? body.error?.details, error: body.error };
  };
  const statuses = (outcome: any): Record<string, string> => Object.fromEntries(outcome.records.map((row: any) => [row.id, row.status]));

  beforeAll(async () => {
    stack = await bootStack(fixture, { extraPlugins: [confirmationServicePlugin as never, new MCPServerPlugin()] });
    admin = await stack.signIn();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  describe('a selection with locked rows', () => {
    let open: string[];
    let closed: string[];
    let other: string;

    beforeAll(async () => {
      open = [await create(LOCKED, { name: 'open 1', batch: 'q4' }), await create(LOCKED, { name: 'open 2', batch: 'q4' })];
      closed = [
        await create(LOCKED, { name: 'closed 1', batch: 'q4', period_closed: true }),
        await create(LOCKED, { name: 'closed 2', batch: 'q4', period_closed: true }),
      ];
      other = await create(LOCKED, { name: 'another batch', batch: 'q1' });
    }, 60_000);

    it('preview: an unconfirmed call answers the count and a sample, and deletes nothing', async () => {
      const refused = await tool('delete_records', { objectName: LOCKED, where: { batch: 'q4' } });

      expect(refused.isError, refused.text).toBe(true);
      expect(refused.payload.error).toMatchObject({
        code: 'ACTION_CONFIRMATION_REQUIRED',
        status: 428,
        details: { actionName: 'delete_records', objectName: LOCKED, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER },
      });
      expect(refused.payload.preview).toMatchObject({ object: LOCKED, matched: 4, wouldAttempt: 4, cap: 200 });
      expect([...refused.payload.preview.sampleRecordIds].sort()).toEqual([...open, ...closed].sort());

      // Nothing was deleted: every record still reads over REST.
      for (const id of [...open, ...closed, other]) expect(await readStatus(LOCKED, id), `record ${id}`).toBe(200);
    }, 60_000);

    it('control: REST DELETE refuses the same administrator on a locked row', async () => {
      const res = await stack.apiAs(admin, 'DELETE', `/data/${LOCKED}/${closed[0]}`);
      expect(res.status, await res.clone().text()).toBe(409);
      expect(await readStatus(LOCKED, closed[0]!)).toBe(200);
    }, 60_000);

    it('confirm: true deletes nothing and asks the person, who is shown the exact records', async () => {
      const { handOff, ec } = await asked(LOCKED, { where: { batch: 'q4' } });
      expect(handOff).toMatchObject({ kind: 'record_delete', toolName: 'delete_records', objectName: LOCKED, permanent: false, door: 'mcp' });
      expect(handOff).not.toHaveProperty('more');
      expect(handOff.records.map((r) => r.id).sort()).toEqual([...open, ...closed].sort());
      expect(handOff.records.map((r) => r.name).sort()).toEqual(['closed 1', 'closed 2', 'open 1', 'open 2']);
      for (const record of handOff.records) expect(Number.isNaN(Date.parse(String(record.version)))).toBe(false);
      expect(ec.userId).toBeTruthy();
      for (const id of [...open, ...closed, other]) expect(await readStatus(LOCKED, id), `record ${id}`).toBe(200);
    }, 60_000);

    it('approved, as an administrator: the unlocked rows go, the locked rows stay and say why', async () => {
      const { status, outcome } = await approve(items.at(-1)!);

      expect(status, JSON.stringify(outcome)).toBe(200);
      expect(outcome).toMatchObject({ objectName: LOCKED, deleted: 2 });
      expect(statuses(outcome)).toEqual({ [open[0]!]: 'deleted', [open[1]!]: 'deleted', [closed[0]!]: 'refused', [closed[1]!]: 'refused' });
      for (const row of outcome.records) {
        if (row.status === 'deleted') expect(row.recycleBinEntryId, 'the bin keeps it').toBeTruthy();
        else expect(row).toMatchObject({ code: 'RECORD_LOCKED', message: LOCK_SENTENCE });
      }

      // Ground truth over REST: the administrator's delete did not get past the lock.
      for (const id of closed) expect(await readStatus(LOCKED, id), `locked record ${id}`).toBe(200);
      for (const id of open) expect(await readStatus(LOCKED, id), `open record ${id}`).toBe(404);
      // Outside the selection: untouched.
      expect(await readStatus(LOCKED, other)).toBe(200);
    }, 60_000);

    it('approved twice, or with nothing left to delete: no record goes, and the answer is an error with each outcome', async () => {
      const again = await approve(items.at(-1)!);
      expect(again.status).toBe(409);
      expect(Object.values(statuses(again.outcome)).sort()).toEqual(['not_found', 'not_found', 'refused', 'refused']);
    }, 60_000);

    it('a record edited while the person decides is changed, one deleted meanwhile is not found, and the rest go', async () => {
      const [edited, gone, kept] = [await create(BULK, { name: 'edited', batch: 'wait' }), await create(BULK, { name: 'gone', batch: 'wait' }), await create(BULK, { name: 'kept', batch: 'wait' })];
      const item = await asked(BULK, { where: { batch: 'wait' } });
      expect((await stack.apiAs(admin, 'PATCH', `/data/${BULK}/${edited}`, { name: 'edited again' })).status).toBe(200);
      expect((await stack.apiAs(admin, 'DELETE', `/data/${BULK}/${gone}`)).status).toBeLessThan(300);

      const { status, outcome } = await approve(item);
      expect(status).toBe(200);
      expect(statuses(outcome)).toEqual({ [edited!]: 'changed', [gone!]: 'not_found', [kept!]: 'deleted' });
      expect(await readStatus(BULK, edited!)).toBe(200);
    }, 60_000);

    it('only the person approves: an agent, delegated or not, and a call without confirm delete nothing', async () => {
      const id = await create(BULK, { name: 'who approves', batch: 'who' });
      const item = await asked(BULK, { recordIds: [id] });
      const as = async (over: object, confirm = true) => (await dispatchRecordDelete(stack.kernel as never, {
        executionContext: { ...item.ec, ...over }, objectName: BULK, records: item.handOff.records, permanent: false, ...(confirm ? { confirm } : {}),
      } as never)).status;
      expect(await as({ principalKind: 'agent', onBehalfOf: { userId: item.ec.userId, principalKind: 'human' } })).toBe(403);
      expect(await as({ principalKind: 'agent' })).toBe(403);
      expect(await as({}, false)).toBe(428);
      expect(await as({ userId: undefined })).toBe(401);
      expect(await readStatus(BULK, id)).toBe(200);
    }, 60_000);

    it('the sixth single delete in ten minutes asks the person; REST DELETE is not counted', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 7; i++) ids.push(await create(BULK, { name: `single ${i}`, batch: 'single' }));
      const before = items.length;
      expect((await stack.apiAs(admin, 'DELETE', `/data/${BULK}/${ids[6]}`)).status).toBeLessThan(300);
      // Six at once: five run, one asks.
      const answers = await Promise.all(ids.slice(0, 6).map((recordId) => tool('delete_record', { objectName: BULK, recordId, [AI_ACTION_CONFIRMATION_MEMBER]: true })));
      expect(answers.filter((a) => a.payload.recycleBinEntryId !== undefined)).toHaveLength(5);
      expect(answers.filter((a) => a.payload.status === 'pending_confirmation')).toHaveLength(1);
      expect(items.slice(before).map((item) => [item.handOff.toolName, item.handOff.records.length])).toEqual([['delete_record', 1]]);
      expect(await readStatus(BULK, items.at(-1)!.handOff.records[0]!.id)).toBe(200);
    }, 60_000);
  });

  it('the cap, on a host whose maximum page size IS the cap: 203 rows, one call asks about 200 and says more match, the next asks about the 3', async () => {
    const rows = Array.from({ length: 203 }, (_, i) => ({ name: `bulk ${i}`, batch: 'cap' }));
    for (const slice of [rows.slice(0, 200), rows.slice(200)]) {
      const res = await stack.apiAs(admin, 'POST', `/data/${BULK}/createMany`, slice);
      expect(res.status, await res.clone().text()).toBeLessThan(300);
    }

    await withReadWindow({ OS_DATA_MAX_PAGE_SIZE: '200' }, async () => {
      // Lit control: this host refuses a read one row past the cap.
      const over = await stack.apiAs(admin, 'GET', `/data/${BULK}?limit=201`);
      expect(over.status, await over.clone().text()).toBe(400);
      expect(await over.text()).toContain('MAX_RECORDS_EXCEEDED');

      const preview = await tool('delete_records', { objectName: BULK, where: { batch: 'cap' } });
      expect(preview.isError).toBe(true);
      expect(preview.payload.preview, preview.text).toMatchObject({ matched: 203, wouldAttempt: 200, cap: 200 });

      const first = await asked(BULK, { where: { batch: 'cap' } });
      expect(first.handOff).toMatchObject({ more: true, matched: 203 });
      expect(first.handOff.records).toHaveLength(200);
      expect(first.handOff.records.filter((r) => r.name !== undefined)).toHaveLength(10);
      expect((await approve(first)).outcome.deleted).toBe(200);

      const second = await asked(BULK, { where: { batch: 'cap' } });
      expect(second.handOff).not.toHaveProperty('more');
      expect((await approve(second)).outcome.deleted).toBe(3);

      const after = await tool('delete_records', { objectName: BULK, where: { batch: 'cap' } });
      expect(after.payload.preview).toMatchObject({ matched: 0, wouldAttempt: 0 });
    });
  }, 180_000);

  it('a host whose maximum page size is under the cap: the call runs at that size and says so', async () => {
    const ids = [
      await create(BULK, { name: 'small 1', batch: 'small' }),
      await create(BULK, { name: 'small 2', batch: 'small' }),
      await create(BULK, { name: 'small 3', batch: 'small' }),
    ];

    await withReadWindow({ OS_DATA_MAX_PAGE_SIZE: '2' }, async () => {
      const preview = await tool('delete_records', { objectName: BULK, where: { batch: 'small' } });
      expect(preview.payload.preview, preview.text).toMatchObject({ matched: 3, wouldAttempt: 2, cap: 2 });

      const item = await asked(BULK, { where: { batch: 'small' } });
      expect(item.handOff).toMatchObject({ more: true, matched: 3 });
      expect((await approve(item)).outcome.deleted).toBe(2);

      const tooMany = await tool('delete_records', { objectName: BULK, recordIds: ids, [AI_ACTION_CONFIRMATION_MEMBER]: true });
      expect(tooMany.isError).toBe(true);
      expect(tooMany.text).toContain('at most 2 ids per call');
    });
    const left = (await Promise.all(ids.map((id) => readStatus(BULK, id)))).filter((s) => s === 200);
    expect(left).toHaveLength(1);
  }, 120_000);

  describe('a rule\'s refusal is one row\'s answer; a fault ends the walk', () => {
    let plain: string[];
    let approved: string;
    let broken: string;

    beforeAll(async () => {
      plain = [
        await create(GUARDED, { name: 'plain 1' }),
        await create(GUARDED, { name: 'plain 2' }),
        await create(GUARDED, { name: 'plain 3' }),
      ];
      approved = await create(GUARDED, { name: 'approved', approved: true });
      broken = await create(GUARDED, { name: 'broken', broken: true });
    }, 60_000);

    it('control: REST DELETE answers the body\'s refusal 400 HOOK_ABORTED and the code hook\'s crash 500', async () => {
      const refused = await stack.apiAs(admin, 'DELETE', `/data/${GUARDED}/${approved}`);
      const refusedBody = await refused.text();
      expect(refused.status, refusedBody).toBe(400);
      expect(refusedBody).toContain('HOOK_ABORTED');
      expect(refusedBody).toContain(APPROVED_SENTENCE);

      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const crashed = await stack.apiAs(admin, 'DELETE', `/data/${GUARDED}/${broken}`);
        expect(crashed.status, await crashed.clone().text()).toBe(500);
      } finally {
        errors.mockRestore();
      }
      expect(await readStatus(GUARDED, approved)).toBe(200);
      expect(await readStatus(GUARDED, broken)).toBe(200);
    }, 60_000);

    it('approved: the refused row stays and the walk goes on; the fault stops it, and the rest are not attempted', async () => {
      const item = await asked(GUARDED, { recordIds: [plain[0], approved, plain[1], broken, plain[2]] });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      let answer: Awaited<ReturnType<typeof approve>>;
      try {
        answer = await approve(item);
      } finally {
        errors.mockRestore();
      }

      expect(answer.status).toBe(200);
      expect(answer.outcome).toMatchObject({ deleted: 2 });
      expect(answer.outcome.records.map((row: any) => row.status)).toEqual(['deleted', 'refused', 'deleted', 'failed', 'not_attempted']);
      expect(answer.outcome.records[1]).toMatchObject({ id: approved, code: 'HOOK_ABORTED', message: APPROVED_SENTENCE });
      // A fault's own text stays in the server's log, as at the data door.
      expect(JSON.stringify(answer.outcome)).not.toContain(FAULT_SENTENCE);

      // Ground truth over REST.
      expect(await readStatus(GUARDED, plain[0]!)).toBe(404);
      expect(await readStatus(GUARDED, plain[1]!)).toBe(404);
      expect(await readStatus(GUARDED, approved)).toBe(200);
      expect(await readStatus(GUARDED, broken)).toBe(200);
      // Past the fault: never attempted.
      expect(await readStatus(GUARDED, plain[2]!)).toBe(200);
    }, 60_000);
  });
});
