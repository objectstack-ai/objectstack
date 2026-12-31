// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#35402] Change Owner, the server half: which objects offer it, the target,
// the per-row report, and the notification.

import { describe, it, expect, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { OWNER_FIELD_DEF, QUEUE_FIELD_DEF } from '@objectstack/spec/data';
import {
  CHANGE_OWNER_DISABLED,
  CHANGE_OWNER_NOTIFICATION_TEXT,
  CHANGE_OWNER_NOTIFICATION_TOPIC,
  CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR,
  changeOwnerOffReason,
  changeRecordOwner,
  changeRecordsOwner,
  transferCascadeRelations,
  type ChangeOwnerEngine,
} from './change-record-owner.js';
import { USER_WORK_TRANSFER_ROW_CAP, UserWorkTransferRefusal } from './user-assigned-work.js';
import { recordNotFoundError } from '../utils/record-not-found.js';

type Row = Record<string, any>;

// Registered shapes, as `applySystemFields` leaves them: the owner column and
// the queue column ride together on an owner-bearing object (ADR-0142 D3).
const lead = { name: 'lead', label: 'Lead', sharingModel: 'private', fields: { name: { type: 'text' }, owner_id: OWNER_FIELD_DEF, queue: QUEUE_FIELD_DEF } };
const pinned = { ...lead, name: 'pinned_lead', userActions: { transfer: false } };
const line = { name: 'invoice_line', sharingModel: 'controlled_by_parent', fields: { owner_id: OWNER_FIELD_DEF, queue: QUEUE_FIELD_DEF } };
const lineOptedIn = { ...line, name: 'contract_line', userActions: { transfer: true } };
const orgOwned = { name: 'setting_row', ownership: 'org', fields: { name: { type: 'text' } } };
const managed = { name: 'auth_session', managedBy: 'better-auth', fields: { user_id: { type: 'lookup', reference: 'sys_user' } } };
const platform = { name: 'sys_team', fields: { name: { type: 'text' } } };
const noQueue = { name: 'memo', fields: { owner_id: OWNER_FIELD_DEF } };
// [#36262] An external (ADR-0015) object with a provable owner: the injection
// still registers `queue` beside `owner_id`, with no column behind it.
const extAccount = {
  name: 'ext_account', label: 'Account', sharingModel: 'private', external: { remoteName: 'accounts' },
  fields: { name: { type: 'text' }, owner_id: { type: 'lookup', reference: 'sys_user', label: 'Account owner' }, queue: QUEUE_FIELD_DEF },
};
// [#36262] The registered list shape of `fields`, the platform's queue column among them.
const listed = {
  name: 'listed_lead', sharingModel: 'private',
  fields: [{ name: 'name', type: 'text' }, { name: 'owner_id', ...OWNER_FIELD_DEF }, { name: 'queue', ...QUEUE_FIELD_DEF }],
};
// [#36262] A field the author named `queue`: theirs, not the ownership queue.
const authoredQueue = { name: 'ticket', sharingModel: 'private', fields: { owner_id: OWNER_FIELD_DEF, queue: { type: 'text', label: 'Support queue' } } };
// [#35315 phase 2] The cascade's children of `lead`: one declared cascade, one
// plain lookup, and — registered raw, past the parse that refuses it — a
// cascade on a controlled_by_parent detail, which is never a candidate.
const leadTask = { name: 'lead_task', label: 'Task', sharingModel: 'private', fields: { lead: { type: 'lookup', reference: 'lead', label: 'Lead', transferBehavior: 'cascade' }, owner_id: OWNER_FIELD_DEF } };
const leadCall = { name: 'lead_call', sharingModel: 'private', fields: { lead: { type: 'lookup', reference: 'lead' }, owner_id: OWNER_FIELD_DEF } };
const leadLine = { name: 'lead_line', sharingModel: 'controlled_by_parent', fields: { lead: { type: 'master_detail', reference: 'lead', transferBehavior: 'cascade' }, owner_id: OWNER_FIELD_DEF } };

const SCHEMAS: Record<string, unknown> = Object.fromEntries(
  [lead, pinned, line, lineOptedIn, orgOwned, managed, platform, noQueue, extAccount, listed, authoredQueue, leadTask, leadCall, leadLine].map((o) => [o.name, o]),
);

const CALLER = { userId: 'u_manager', tenantId: 'org_1' };

/**
 * An in-memory engine: by-id updates, a per-row write refusal the way the owner
 * guard throws it, and a `readonlyWhen` lock (`locked`: the keys a lock holds
 * on the row) handled as the engine handles one — stripped and committed
 * without, answering the stored row; refused before any write, as
 * `ERR_READONLY_FIELD_REJECTED`, under `strictReadonlyWrites`.
 */
function fakeEngine(opts: {
  refuse?: (id: string) => unknown;
  hiddenUsers?: string[];
  locked?: (row: Row) => string[];
  disabledPackageObjects?: string[];
  /** Rows the write moves out of the caller's row scope: the update lands, and its read-back is `null`, as the engine answers one. */
  leavesScope?: (object: string, id: string) => boolean;
} = {}) {
  /** Per update call, in order: whether it passed `strictReadonlyWrites: true`. */
  const strictWrites: boolean[] = [];
  const tables: Record<string, Row[]> = {
    sys_user: [{ id: 'u_next', banned: false }, { id: 'u_gone', banned: true }, { id: 'u_manager', banned: false }],
    lead: [{ id: 'l1', owner_id: 'u_a' }, { id: 'l2', owner_id: 'u_b' }, { id: 'l3', owner_id: 'u_a' }],
    contract_line: [{ id: 'c1', owner_id: 'u_a' }],
    memo: [{ id: 'm1', owner_id: 'u_a' }],
    ext_account: [{ id: 'x1', owner_id: 'u_a' }],
    listed_lead: [{ id: 'd1', owner_id: 'u_a' }],
    ticket: [{ id: 'k1', owner_id: 'u_a' }],
    lead_task: [
      { id: 't1', lead: 'l1', owner_id: 'u_a' },
      { id: 't2', lead: 'l1', owner_id: 'u_b' },
      { id: 't3', lead: 'l1', owner_id: 'u_a' },
      { id: 't4', lead: 'l2', owner_id: 'u_b' },
    ],
    lead_call: [{ id: 'k1', lead: 'l1', owner_id: 'u_a' }],
    lead_line: [{ id: 'n1', lead: 'l1', owner_id: 'u_a' }],
  };
  // Equality on plain fields, and `{ $in: [...] }` on one; a combinator this double does not implement is refused, never read as a field.
  const matches = (r: Row, where: Row | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`mock find: the ${k} combinator is not implemented`);
    if (v !== null && typeof v === 'object' && Array.isArray((v as Row).$in)) return (v as Row).$in.includes(r[k]);
    return r[k] === v;
  });
  const calls: Array<{ op: string; object: string; data?: Row; where?: Row; context?: unknown }> = [];
  const engine: ChangeOwnerEngine & { tables: typeof tables; calls: typeof calls; strictWrites: typeof strictWrites } = {
    tables,
    calls,
    strictWrites,
    getSchema: (name) => SCHEMAS[name],
    // The engine registry's package predicate: a disabled package's object stays registered (getSchema resolves it).
    registry: { isObjectPackageDisabled: (name: string) => (opts.disabledPackageObjects ?? []).includes(name) },
    getConfigs: () => SCHEMAS,
    async count(object, q) {
      calls.push({ op: 'count', object, where: q?.where, context: q?.context });
      return (tables[object] ?? []).filter((r) => matches(r, q?.where)).length;
    },
    async find(object, q) {
      calls.push({ op: 'find', object, where: q?.where, context: q?.context });
      // Equality on plain fields only; a combinator this double does not implement is refused, never read as a field.
      // A user the caller's read door does not return; an elevated read still finds it.
      const hidden = object === 'sys_user' && !(q?.context as any)?.isSystem ? (opts.hiddenUsers ?? []) : [];
      const reachable = (tables[object] ?? []).filter((r) => !hidden.includes(String(r.id)));
      return reachable.filter((r) => matches(r, q?.where)).slice(0, q?.limit ?? Infinity);
    },
    async update(object, data, o) {
      assertEngineUpdateDispatch(data, o);
      calls.push({ op: 'update', object, data, where: o?.where, context: o?.context });
      strictWrites.push(o?.strictReadonlyWrites === true);
      const row = (tables[object] ?? []).find((r) => r.id === o?.where?.id);
      // The engine's not-found gate: a by-id update reads the row first and
      // throws before the write when the caller cannot reach it (`engine-update.ts`).
      if (!row) throw recordNotFoundError(object, String(o?.where?.id), o?.context as Parameters<typeof recordNotFoundError>[2]);
      const refusal = opts.refuse?.(row.id);
      if (refusal) throw refusal;
      const lockedKeys = (opts.locked?.(row) ?? []).filter((k) => Object.prototype.hasOwnProperty.call(data, k));
      if (lockedKeys.length > 0 && o?.strictReadonlyWrites === true) throw readonlyRejected(object, lockedKeys);
      const kept = Object.fromEntries(Object.entries(data).filter(([k]) => !lockedKeys.includes(k)));
      Object.assign(row, kept);
      // A write that took the row out of the caller's scope reads back nothing, though it landed.
      return opts.leavesScope?.(object, row.id) === true ? null : row;
    },
  };
  return engine;
}

/** The engine's strict refusal of a write a `readonlyWhen` strip would half-apply. */
const readonlyRejected = (object: string, fields: string[]) => Object.assign(
  new Error(`Cannot update ${object}: ${fields.join(', ')} is read-only for this record`),
  { name: 'ReadonlyFieldRejectedError', code: 'ERR_READONLY_FIELD_REJECTED', object, fields },
);

/** A lock on `owner_id` (and, when asked, `queue`) once the record is closed — a `readonlyWhen` that holds. */
const lockedWhenClosed = (keys: string[] = ['owner_id']) => (row: Row) => (row.status === 'closed' ? keys : []);

/** What the messaging service answers an emit that went out: one row taken by the outbox. */
const SENT = { notificationId: 'n1', deduped: false, deliveries: [], delivered: 0, enqueued: 1, failed: 0, suppressed: [] };

/** The owner guard's refusal of an owner change without the transfer grant, as plugin-security throws it. */
const transferDenied = () => Object.assign(
  new Error("[Security] Access denied: 'owner_id' on 'lead' is system-managed — changing the owner requires the transfer grant (allowTransfer or modifyAllRecords)"),
  { name: 'PermissionDeniedError', code: 'PERMISSION_DENIED', status: 403 },
);

async function refusalOf(p: Promise<unknown>): Promise<any> {
  return p.then(() => { throw new Error('expected a refusal'); }, (e) => e);
}

describe('[#35402] which objects offer Change Owner', () => {
  it('an owner-bearing object offers it by default; a pinned one, a detail, and the structurally ineligible do not', () => {
    expect(changeOwnerOffReason('lead', lead)).toBeUndefined();
    expect(changeOwnerOffReason('contract_line', lineOptedIn)).toBeUndefined();
    expect(changeOwnerOffReason('pinned_lead', pinned)).toMatch(/userActions\.transfer/);
    expect(changeOwnerOffReason('invoice_line', line)).toMatch(/controlled_by_parent/);
    expect(changeOwnerOffReason('setting_row', orgOwned)).toMatch(/ownership: 'org'/);
    expect(changeOwnerOffReason('auth_session', managed)).toMatch(/managedBy/);
    expect(changeOwnerOffReason('sys_team', platform)).toMatch(/system object/);
  });

  for (const object of ['pinned_lead', 'invoice_line', 'setting_row', 'auth_session', 'sys_team']) {
    it(`refuses '${object}' as a whole, 403 CHANGE_OWNER_DISABLED, before any read or write — single and bulk`, async () => {
      const engine = fakeEngine();
      const single = await refusalOf(changeRecordOwner(engine, object, 'x1', { ownerId: 'u_next' }, CALLER));
      expect({ code: single.code, status: single.status, object: single.object }).toEqual({ code: CHANGE_OWNER_DISABLED, status: 403, object });
      const bulk = await refusalOf(changeRecordsOwner(engine, object, ['x1', 'x2'], { ownerId: 'u_next' }, CALLER));
      expect({ code: bulk.code, status: bulk.status }).toEqual({ code: CHANGE_OWNER_DISABLED, status: 403 });
      expect(engine.calls).toEqual([]);
    });
  }

  it('an unknown object is 404 OBJECT_NOT_FOUND', async () => {
    const err = await refusalOf(changeRecordOwner(fakeEngine(), 'nope', 'x1', { ownerId: 'u_next' }, CALLER));
    expect({ code: err.code, status: err.status }).toEqual({ code: 'OBJECT_NOT_FOUND', status: 404 });
  });

  it('a controlled_by_parent detail that opts in takes the change', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'contract_line', 'c1', { ownerId: 'u_next' }, CALLER);
    expect(result).toEqual({ object: 'contract_line', id: 'c1', ownerId: 'u_next', notified: false });
    expect(engine.tables.contract_line[0]!.owner_id).toBe('u_next');
  });
});

describe('an unparsed external object whose owner_id copies the platform\'s column with other words', () => {
  const copied = {
    name: 'ext_supplier', external: { remoteName: 'supplier' },
    fields: { owner_id: { ...OWNER_FIELD_DEF, label: 'Buyer', description: 'Who buys from this supplier.' } },
  };

  it('is read as the author\'s; the platform\'s own column is refused', () => {
    expect(changeOwnerOffReason('ext_supplier', copied)).toBeUndefined();
    expect(changeOwnerOffReason('ext_supplier', { ...copied, fields: { owner_id: OWNER_FIELD_DEF } })).toContain('external object');
  });
});

describe('[#35402] changeRecordOwner — one record', () => {
  it('writes owner_id alone, by id, under the caller\'s own context', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER);
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: 'u_next', notified: false });
    const writes = engine.calls.filter((c) => c.op === 'update');
    expect(writes).toEqual([{ op: 'update', object: 'lead', data: { owner_id: 'u_next' }, where: { id: 'l1' }, context: CALLER }]);
    expect(engine.strictWrites).toEqual([true]);
  });

  it('[ADR-0142 D3] a queue target leaves the owner empty and names the queue', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'lead', 'l1', { queue: 'triage' }, CALLER);
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: null, queue: 'triage', notified: false });
    expect(engine.calls.find((c) => c.op === 'update')?.data).toEqual({ owner_id: null, queue: 'triage' });
  });

  it('a queue target on an object with no queue column is refused before any write', async () => {
    const engine = fakeEngine();
    const err = await refusalOf(changeRecordOwner(engine, 'ext_account', 'x1', { queue: 'triage' }, CALLER));
    expect(err).toBeInstanceOf(UserWorkTransferRefusal);
    expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('edit without the transfer grant: the owner guard\'s own refusal comes back unchanged', async () => {
    const engine = fakeEngine({ refuse: () => transferDenied() });
    const err = await refusalOf(changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER));
    expect({ code: err.code, status: err.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(engine.tables.lead[0]!.owner_id).toBe('u_a');
  });

  it('a row out of reach is 404 RECORD_NOT_FOUND', async () => {
    const err = await refusalOf(changeRecordOwner(fakeEngine(), 'lead', 'l9', { ownerId: 'u_next' }, CALLER));
    expect({ code: err.code, status: err.status }).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
  });

  it('a banned or unknown person is refused before any write, naming ownerId', async () => {
    for (const [ownerId, status, code] of [['u_gone', 400, 'reference_user_banned'], ['u_none', 404, 'reference_not_found']] as const) {
      const engine = fakeEngine();
      const err = await refusalOf(changeRecordOwner(engine, 'lead', 'l1', { ownerId }, CALLER));
      expect(err).toBeInstanceOf(UserWorkTransferRefusal);
      expect(err.status).toBe(status);
      expect(err.field).toEqual({ field: 'ownerId', code });
      expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
    }
  });

  it('[#29029] a person the caller cannot read answers as unknown, active or banned, single and bulk, and the ban is not read', async () => {
    for (const ownerId of ['u_next', 'u_gone']) {
      for (const run of [
        (e: ReturnType<typeof fakeEngine>) => changeRecordOwner(e, 'lead', 'l1', { ownerId }, CALLER),
        (e: ReturnType<typeof fakeEngine>) => changeRecordsOwner(e, 'lead', ['l1', 'l2'], { ownerId }, CALLER),
      ]) {
        const engine = fakeEngine({ hiddenUsers: ['u_next', 'u_gone'] });
        const err = await refusalOf(run(engine));
        expect(err).toBeInstanceOf(UserWorkTransferRefusal);
        expect({ status: err.status, field: err.field }).toEqual({ status: 404, field: { field: 'ownerId', code: 'reference_not_found' } });
        expect(engine.calls.some((c) => c.object === 'sys_user' && (c.context as any)?.isSystem)).toBe(false);
        expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
      }
    }
  });
});

describe('[#36262] a queue target asks for the queue column with storage behind it, as the engine does', () => {
  it('an external object with an owner, whose injected queue has no column, is refused 400 before any write: single and bulk', async () => {
    const engine = fakeEngine();
    const single = await refusalOf(changeRecordOwner(engine, 'ext_account', 'x1', { queue: 'triage' }, CALLER));
    expect({ code: single.code, status: single.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    expect(single.message).toMatch(/^'ext_account' has no ownership queue column/);
    const bulk = await refusalOf(changeRecordsOwner(engine, 'ext_account', ['x1'], { queue: 'triage' }, CALLER));
    expect({ code: bulk.code, status: bulk.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
    expect(engine.tables.ext_account[0]).toEqual({ id: 'x1', owner_id: 'u_a' });
  });

  it('the external object still takes a person target: only the queue column is missing', async () => {
    const result = await changeRecordOwner(fakeEngine(), 'ext_account', 'x1', { ownerId: 'u_next' }, CALLER);
    expect(result).toEqual({ object: 'ext_account', id: 'x1', ownerId: 'u_next', notified: false });
  });

  it('list-shaped fields with the platform\'s queue column are admitted, single and bulk', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'listed_lead', 'd1', { queue: 'triage' }, CALLER);
    expect(result).toEqual({ object: 'listed_lead', id: 'd1', ownerId: null, queue: 'triage', notified: false });
    const report = await changeRecordsOwner(engine, 'listed_lead', ['d1'], { queue: 'triage' }, CALLER);
    expect(report).toMatchObject({ updated: 1, failed: 0 });
  });

  it('control: a local object with the provisioned queue column is admitted, whether its document lists the column or the injection adds it', async () => {
    for (const [object, id] of [['lead', 'l1'], ['memo', 'm1']] as const) {
      const engine = fakeEngine();
      const result = await changeRecordOwner(engine, object, id, { queue: 'triage' }, CALLER);
      expect(result, object).toEqual({ object, id, ownerId: null, queue: 'triage', notified: false });
    }
  });

  it('a field the author named queue is not the ownership queue: refused 400 before any write', async () => {
    const engine = fakeEngine();
    const err = await refusalOf(changeRecordOwner(engine, 'ticket', 'k1', { queue: 'triage' }, CALLER));
    expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
  });
});

describe('[#35402] changeRecordsOwner — the bulk form', () => {
  it('a mixed batch: one moves, one refused by the owner guard, one out of reach — every failure listed with its id', async () => {
    const engine = fakeEngine({ refuse: (id) => (id === 'l2' ? transferDenied() : undefined) });
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2', 'l9'], { ownerId: 'u_next' }, CALLER);
    expect(report).toMatchObject({
      object: 'lead',
      field: 'owner_id',
      ownerId: 'u_next',
      updated: 1,
      failed: 2,
      notified: false,
    });
    expect(report.failures.map((f) => [f.id, f.code])).toEqual([['l2', 'PERMISSION_DENIED'], ['l9', 'RECORD_NOT_FOUND']]);
    // Per-row by-id updates under the caller's context — never a predicate update.
    const writes = engine.calls.filter((c) => c.op === 'update');
    expect(writes.map((w) => w.where)).toEqual([{ id: 'l1' }, { id: 'l2' }, { id: 'l9' }]);
    expect(writes.every((w) => w.context === CALLER)).toBe(true);
    expect(engine.strictWrites).toEqual([true, true, true]);
    expect(engine.tables.lead.map((r) => r.owner_id)).toEqual(['u_next', 'u_b', 'u_a']);
  });

  it('a row failure is worded by the serving door\'s describer when one is given', async () => {
    const engine = fakeEngine({ refuse: () => transferDenied() });
    const describeFailure = vi.fn(() => ({ code: 'PERMISSION_DENIED', message: 'You cannot change who owns this record.' }));
    const report = await changeRecordsOwner(engine, 'lead', ['l1'], { ownerId: 'u_next' }, CALLER, { describeFailure });
    expect(report.failures).toEqual([{ id: 'l1', code: 'PERMISSION_DENIED', message: 'You cannot change who owns this record.' }]);
  });

  it('refuses an empty list, a repeated id and a list past the #30205 row cap, before any write', async () => {
    const tooMany = Array.from({ length: USER_WORK_TRANSFER_ROW_CAP + 1 }, (_, i) => `l${i}`);
    for (const ids of [[], ['l1', 'l1'], tooMany]) {
      const engine = fakeEngine();
      const err = await refusalOf(changeRecordsOwner(engine, 'lead', ids, { ownerId: 'u_next' }, CALLER));
      expect(err).toBeInstanceOf(UserWorkTransferRefusal);
      expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
      expect(engine.calls).toEqual([]);
    }
    expect(USER_WORK_TRANSFER_ROW_CAP).toBe(500);
  });

  it('[ADR-0142 D3] moves a list to a queue', async () => {
    const engine = fakeEngine();
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l3'], { queue: 'triage' }, CALLER);
    expect(report).toMatchObject({ ownerId: null, queue: 'triage', updated: 2, failed: 0 });
    expect(engine.tables.lead.filter((r) => r.queue === 'triage').map((r) => r.owner_id)).toEqual([null, null]);
  });
});

describe('a hand-away whose read-back is out of the caller\'s scope moved: the engine\'s null read-back is not "not found"', () => {
  // Every row of `lead` reads back `null` once written: the move took it out of the caller's scope.
  const scoped = () => fakeEngine({ leavesScope: (object) => object === 'lead' });

  it('single: answers the move and tells the new owner', async () => {
    const engine = scoped();
    const messaging = { emit: vi.fn(async () => SENT) };
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: 'u_next', notified: true });
    expect(engine.tables.lead[0]!.owner_id).toBe('u_next');
    expect(messaging.emit).toHaveBeenCalledTimes(1);
  });

  it('bulk: the row counts under updated, none under failed, and the notice names it', async () => {
    const engine = scoped();
    const messaging = { emit: vi.fn(async () => SENT) };
    const report = await changeRecordsOwner(engine, 'lead', ['l1'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(report).toMatchObject({ updated: 1, failed: 0, failures: [], notified: true });
    expect((messaging.emit.mock.calls[0] as any[])[0].payload.recordIds).toEqual(['l1']);
  });

  it('a queue target whose read-back is null moved too', async () => {
    const result = await changeRecordOwner(scoped(), 'lead', 'l1', { queue: 'triage' }, CALLER);
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: null, queue: 'triage', notified: false });
  });

  it('a cascade still runs from a moved record, and a child whose read-back is null counts as moved', async () => {
    const engine = fakeEngine({ leavesScope: () => true });
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(result.cascade).toEqual([{ object: 'lead_task', field: 'lead', updated: 2, failed: 0, failures: [], remaining: 0 }]);
    expect(engine.tables.lead_task.map((r) => [r.id, r.owner_id])).toEqual([['t1', 'u_next'], ['t2', 'u_b'], ['t3', 'u_next'], ['t4', 'u_b']]);
  });

  it('a row that is not there is the engine\'s own 404 RECORD_NOT_FOUND, thrown before the write: single refused, bulk lists it', async () => {
    const single = await refusalOf(changeRecordOwner(scoped(), 'lead', 'l9', { ownerId: 'u_next' }, CALLER));
    expect({ code: single.code, status: single.status }).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
    const report = await changeRecordsOwner(scoped(), 'lead', ['l1', 'l9'], { ownerId: 'u_next' }, CALLER);
    expect(report).toMatchObject({ updated: 1, failed: 1 });
    expect(report.failures.map((f) => [f.id, f.code])).toEqual([['l9', 'RECORD_NOT_FOUND']]);
  });
});

describe('a readonlyWhen lock that holds: the answer is what was saved, not what was asked', () => {
  const closed = (engine: ReturnType<typeof fakeEngine>, ids: string[]) => {
    for (const r of engine.tables.lead) if (ids.includes(r.id)) r.status = 'closed';
  };

  it('single: a locked owner_id is the row\'s refusal, 403 FIELD_NOT_ACCESSIBLE, nothing written and nobody told', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    closed(engine, ['l1']);
    const messaging = { emit: vi.fn(async () => SENT) };
    const err = await refusalOf(changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging }));
    expect({ code: err.code, status: err.status, fields: err.fields }).toEqual({ code: 'FIELD_NOT_ACCESSIBLE', status: 403, fields: ['owner_id'] });
    expect(engine.tables.lead[0]!.owner_id).toBe('u_a');
    expect(messaging.emit).not.toHaveBeenCalled();
  });

  it('bulk: the locked row is listed under failures with that code, the rest move, and the notice names only the moved', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    closed(engine, ['l2']);
    const messaging = { emit: vi.fn(async () => SENT) };
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(report).toMatchObject({ updated: 2, failed: 1, notified: true });
    expect(report.failures.map((f) => [f.id, f.code])).toEqual([['l2', 'FIELD_NOT_ACCESSIBLE']]);
    expect(engine.tables.lead.map((r) => r.owner_id)).toEqual(['u_next', 'u_b', 'u_next']);
    expect((messaging.emit.mock.calls[0] as any[])[0].payload.recordIds).toEqual(['l1', 'l3']);
  });

  it('bulk: every row locked moves nothing and sends no notification', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    closed(engine, ['l1', 'l3']);
    const messaging = { emit: vi.fn(async () => SENT) };
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(report).toMatchObject({ updated: 0, failed: 2, notified: false });
    expect(messaging.emit).not.toHaveBeenCalled();
  });

  it('[ADR-0142 D3] a queue target whose owner_id is locked: refused whole, the queue does not land either', async () => {
    const single = fakeEngine({ locked: lockedWhenClosed() });
    closed(single, ['l1']);
    const err = await refusalOf(changeRecordOwner(single, 'lead', 'l1', { queue: 'triage' }, CALLER));
    expect({ code: err.code, status: err.status, fields: err.fields }).toEqual({ code: 'FIELD_NOT_ACCESSIBLE', status: 403, fields: ['owner_id'] });
    expect(single.tables.lead[0]).toMatchObject({ owner_id: 'u_a' });
    expect(single.tables.lead[0]!.queue).toBeUndefined();

    const bulk = fakeEngine({ locked: lockedWhenClosed() });
    closed(bulk, ['l1']);
    const report = await changeRecordsOwner(bulk, 'lead', ['l1', 'l3'], { queue: 'triage' }, CALLER);
    expect(report).toMatchObject({ ownerId: null, queue: 'triage', updated: 1, failed: 1 });
    expect(report.failures.map((f) => [f.id, f.code])).toEqual([['l1', 'FIELD_NOT_ACCESSIBLE']]);
    expect(bulk.tables.lead[0]!.queue).toBeUndefined();
  });

  it('a lock that does not hold for the row changes nothing: the move lands', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER);
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: 'u_next', notified: false });
    expect(engine.tables.lead[0]!.owner_id).toBe('u_next');
  });
});

describe('notified is read off the emit answer', () => {
  const answered = (counts: { delivered: number; enqueued: number }) => ({ ...SENT, ...counts });

  it('zero delivered and zero enqueued (a muted topic, an unavailable channel) is notified: false, single and bulk', async () => {
    const messaging = { emit: vi.fn(async () => answered({ delivered: 0, enqueued: 0 })) };
    const single = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(single.notified).toBe(false);
    const bulk = await changeRecordsOwner(fakeEngine(), 'lead', ['l1', 'l2'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(bulk.notified).toBe(false);
    expect(messaging.emit).toHaveBeenCalledTimes(2);
  });

  it('a delivered row or an enqueued row is notified: true', async () => {
    for (const counts of [{ delivered: 1, enqueued: 0 }, { delivered: 0, enqueued: 2 }]) {
      const messaging = { emit: vi.fn(async () => answered(counts)) };
      const result = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
      expect(result.notified, JSON.stringify(counts)).toBe(true);
    }
  });
});

describe('[#35402] notify', () => {
  it('tells the new owner once, naming the record, only when asked', async () => {
    const messaging = { emit: vi.fn(async () => SENT) };
    const quiet = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { messaging });
    expect(quiet.notified).toBe(false);
    expect(messaging.emit).not.toHaveBeenCalled();

    const told = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(told.notified).toBe(true);
    expect(messaging.emit).toHaveBeenCalledTimes(1);
    expect(messaging.emit).toHaveBeenCalledWith(expect.objectContaining({
      topic: CHANGE_OWNER_NOTIFICATION_TOPIC,
      audience: ['u_next'],
      source: { object: 'lead', id: 'l1' },
      actorId: 'u_manager',
      organizationId: 'org_1',
    }));
    // The title rides as catalog keys, rendered in the new owner's language at
    // delivery; the English literal is the same sentence, filled.
    const sent = (messaging.emit.mock.calls[0] as any[])[0];
    expect(sent.keyedText).toEqual({
      titleKey: 'messages.recordOwnerChangedTitle',
      params: { object: { object: 'lead', fallback: 'Lead' } },
    });
    expect(sent.payload.title).toBe('You are now the owner of this Lead record');
  });

  it('the bulk form sends one notification for the rows that moved, none when nothing moved', async () => {
    const messaging = { emit: vi.fn(async () => SENT) };
    const engine = fakeEngine({ refuse: (id) => (id === 'l2' ? transferDenied() : undefined) });
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(report.notified).toBe(true);
    expect(messaging.emit).toHaveBeenCalledTimes(1);
    const sent = (messaging.emit.mock.calls[0] as any[])[0];
    expect(sent.payload.recordIds).toEqual(['l1', 'l3']);
    expect(sent.keyedText).toEqual({
      titleKey: 'messages.recordsOwnerChangedTitle',
      params: { object: { object: 'lead', fallback: 'Lead' }, count: '2' },
    });
    expect(sent.payload.title).toBe('You are now the owner of 2 Lead records');

    const none = await changeRecordsOwner(fakeEngine({ refuse: () => transferDenied() }), 'lead', ['l1'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(none.notified).toBe(false);
    expect(messaging.emit).toHaveBeenCalledTimes(1);
  });

  it('a caller taking a record themselves, a missing service and a failing one all answer notified: false, and the change stands', async () => {
    const self = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_manager' }, CALLER, { notify: true, messaging: { emit: vi.fn(async () => SENT) } });
    expect(self.notified).toBe(false);
    const absent = await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true });
    expect(absent.notified).toBe(false);
    const engine = fakeEngine();
    const failing = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      notify: true,
      messaging: { emit: vi.fn(async () => { throw new Error('outbox down'); }) },
    });
    expect(failing.notified).toBe(false);
    expect(engine.tables.lead[0]!.owner_id).toBe('u_next');
  });
});

describe('[#36261] an object of a disabled package', () => {
  const DISABLED = { code: 'OBJECT_PACKAGE_DISABLED', status: 404 };

  it('single: refused 404 OBJECT_PACKAGE_DISABLED, nothing read, written or sent', async () => {
    const engine = fakeEngine({ disabledPackageObjects: ['lead'] });
    const messaging = { emit: vi.fn(async () => SENT) };
    const err = await refusalOf(changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging }));
    expect({ code: err.code, status: err.status, object: err.object }).toEqual({ ...DISABLED, object: 'lead' });
    expect(engine.calls).toEqual([]);
    expect(messaging.emit).not.toHaveBeenCalled();
    expect(engine.tables.lead[0]!.owner_id).toBe('u_a');
  });

  it('bulk: refused as a whole, 404 OBJECT_PACKAGE_DISABLED, nothing read, written or sent', async () => {
    const engine = fakeEngine({ disabledPackageObjects: ['lead'] });
    const messaging = { emit: vi.fn(async () => SENT) };
    const err = await refusalOf(changeRecordsOwner(engine, 'lead', ['l1', 'l2'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging }));
    expect({ code: err.code, status: err.status, object: err.object }).toEqual({ ...DISABLED, object: 'lead' });
    expect(engine.calls).toEqual([]);
    expect(messaging.emit).not.toHaveBeenCalled();
  });

  it('is asked before the object\'s switch: a switched-off object of a disabled package answers the package refusal', async () => {
    const engine = fakeEngine({ disabledPackageObjects: ['pinned_lead'] });
    const err = await refusalOf(changeRecordOwner(engine, 'pinned_lead', 'x1', { ownerId: 'u_next' }, CALLER));
    expect({ code: err.code, status: err.status }).toEqual(DISABLED);
  });

  it('a request naming a cascade is refused the same way, before any parent or child read or write', async () => {
    const rel = { object: 'lead_task', field: 'lead' };
    for (const run of [
      (e: ReturnType<typeof fakeEngine>) => changeRecordOwner(e, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { cascade: [rel] }),
      (e: ReturnType<typeof fakeEngine>) => changeRecordsOwner(e, 'lead', ['l1', 'l2'], { ownerId: 'u_next' }, CALLER, { cascade: [rel] }),
    ]) {
      const engine = fakeEngine({ disabledPackageObjects: ['lead'] });
      const err = await refusalOf(run(engine));
      expect({ code: err.code, status: err.status }).toEqual(DISABLED);
      expect(engine.calls).toEqual([]);
      expect(engine.tables.lead_task!.map((r) => r.owner_id)).toEqual(['u_a', 'u_b', 'u_a', 'u_b']);
    }
  });

  it('control: the same object with its package enabled takes the change', async () => {
    const engine = fakeEngine({ disabledPackageObjects: ['memo'] });
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER);
    expect(result).toEqual({ object: 'lead', id: 'l1', ownerId: 'u_next', notified: false });
    const report = await changeRecordsOwner(engine, 'lead', ['l2'], { ownerId: 'u_next' }, CALLER);
    expect({ updated: report.updated, failed: report.failed }).toEqual({ updated: 1, failed: 0 });
  });
});

describe('[#35315 phase 2] the Change Owner cascade', () => {
  const ownersOf = (engine: ReturnType<typeof fakeEngine>, object: string) =>
    Object.fromEntries(engine.tables[object]!.map((r) => [r.id, r.owner_id]));

  it('offers only the declared cascades whose child offers Change Owner itself', () => {
    expect(transferCascadeRelations(fakeEngine(), 'lead')).toEqual([
      { object: 'lead_task', field: 'lead', label: 'Task', fieldLabel: 'Lead' },
    ]);
    expect(transferCascadeRelations(fakeEngine(), 'memo')).toEqual([]);
    // A disabled package's child is no candidate.
    const engine = Object.assign(fakeEngine(), { registry: { isObjectPackageDisabled: (n: string) => n === 'lead_task' } });
    expect(transferCascadeRelations(engine, 'lead')).toEqual([]);
  });

  it('offers no cascade to a child whose declared API exposure does not serve update', async () => {
    for (const enable of [{ apiEnabled: false }, { apiMethods: ['get', 'list'] }]) {
      const engine = Object.assign(fakeEngine(), { getConfigs: () => ({ ...SCHEMAS, lead_task: { ...leadTask, enable } }) });
      expect(transferCascadeRelations(engine, 'lead')).toEqual([]);
      await expect(changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
        cascade: [{ object: 'lead_task', field: 'lead' }],
      })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
      expect(engine.calls.filter((c) => c.object === 'lead_task')).toEqual([]);
    }
    // The control: an exposure that serves update keeps the candidate.
    const open = Object.assign(fakeEngine(), { getConfigs: () => ({ ...SCHEMAS, lead_task: { ...leadTask, enable: { apiMethods: ['get', 'list', 'update'] } } }) });
    expect(transferCascadeRelations(open, 'lead').map((c) => c.object)).toEqual(['lead_task']);
  });

  it('moves only the child rows owned by the previous owner, each by id under the caller\'s context', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(result.cascade).toEqual([{ object: 'lead_task', field: 'lead', updated: 2, failed: 0, failures: [], remaining: 0 }]);
    // t2 belongs to someone else and t4 to another lead: neither moves. The
    // plain lookup's row is never touched.
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_next', t2: 'u_b', t3: 'u_next', t4: 'u_b' });
    expect(ownersOf(engine, 'lead_call')).toEqual({ k1: 'u_a' });
    const childWrites = engine.calls.filter((c) => c.op === 'update' && c.object === 'lead_task');
    expect(childWrites.map((w) => [w.where, w.data, w.context])).toEqual([
      [{ id: 't1' }, { owner_id: 'u_next' }, CALLER],
      [{ id: 't3' }, { owner_id: 'u_next' }, CALLER],
    ]);
    // The child rows were read by the parent and its PREVIOUS owner, as the caller.
    expect(engine.calls.find((c) => c.op === 'find' && c.object === 'lead_task')).toMatchObject({
      where: { lead: 'l1', owner_id: 'u_a' }, context: CALLER,
    });
  });

  it('a child row the caller may not transfer is reported with its id and code, never skipped', async () => {
    const engine = fakeEngine({ refuse: (id) => (id === 't3' ? transferDenied() : undefined) });
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(result.ownerId).toBe('u_next');
    expect(result.cascade).toHaveLength(1);
    expect(result.cascade![0]).toMatchObject({ updated: 1, failed: 1, remaining: 0 });
    expect(result.cascade![0]!.failures.map((f) => [f.id, f.code])).toEqual([['t3', 'PERMISSION_DENIED']]);
    expect(ownersOf(engine, 'lead_task')).toMatchObject({ t1: 'u_next', t3: 'u_a' });
  });

  it('the row cap holds: past it, rows stay with the previous owner and are counted in remaining', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
      rowCap: 1,
    });
    expect(result.cascade![0]).toMatchObject({ updated: 1, failed: 0, remaining: 1 });
    expect(engine.calls.filter((c) => c.op === 'update' && c.object === 'lead_task')).toHaveLength(1);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_next', t2: 'u_b', t3: 'u_a', t4: 'u_b' });
  });

  it('a relationship that is not a declared, eligible cascade is never cascaded: the whole call is refused before any write', async () => {
    for (const rel of [{ object: 'lead_call', field: 'lead' }, { object: 'lead_line', field: 'lead' }, { object: 'lead_task', field: 'owner_id' }]) {
      for (const run of [
        (e: ReturnType<typeof fakeEngine>) => changeRecordOwner(e, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { cascade: [rel] }),
        (e: ReturnType<typeof fakeEngine>) => changeRecordsOwner(e, 'lead', ['l1', 'l2'], { ownerId: 'u_next' }, CALLER, { cascade: [rel] }),
      ]) {
        const engine = fakeEngine();
        const err = await refusalOf(run(engine));
        expect(err).toBeInstanceOf(UserWorkTransferRefusal);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err.message).toContain(`'${rel.object}.${rel.field}' is not a Change Owner cascade of 'lead'`);
        expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
        expect(ownersOf(engine, 'lead_line')).toEqual({ n1: 'u_a' });
      }
    }
  });

  it('a cascade with a queue target, or naming one relationship twice, is refused before any write', async () => {
    const rel = { object: 'lead_task', field: 'lead' };
    for (const run of [
      (e: ReturnType<typeof fakeEngine>) => changeRecordOwner(e, 'lead', 'l1', { queue: 'triage' }, CALLER, { cascade: [rel] }),
      (e: ReturnType<typeof fakeEngine>) => changeRecordOwner(e, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { cascade: [rel, rel] }),
    ]) {
      const engine = fakeEngine();
      const err = await refusalOf(run(engine));
      expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
      expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
    }
  });

  it('the bulk form cascades from each moved record\'s own previous owner, and not from a record that did not move', async () => {
    const engine = fakeEngine({ refuse: (id) => (id === 'l3' ? transferDenied() : undefined) });
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2', 'l3'], { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(report).toMatchObject({ updated: 2, failed: 1 });
    // l1 was u_a's: t1 and t3 move. l2 was u_b's: t4 moves. t2 (u_b, under l1) stays.
    expect(report.cascade).toEqual([{ object: 'lead_task', field: 'lead', updated: 3, failed: 0, failures: [], remaining: 0 }]);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_next', t2: 'u_b', t3: 'u_next', t4: 'u_next' });
  });

  it('a multi-value reference that declares cascade is never offered, and a request naming it is refused before any write', async () => {
    // Registered raw, past the parse that refuses `'cascade'` with `multiple: true`.
    const multi = { name: 'lead_tag', sharingModel: 'private', fields: { lead: { type: 'lookup', reference: 'lead', multiple: true, transferBehavior: 'cascade' }, owner_id: OWNER_FIELD_DEF } };
    const engine = Object.assign(fakeEngine(), { getConfigs: () => ({ ...SCHEMAS, lead_tag: multi }) });
    engine.tables.lead_tag = [{ id: 'g1', lead: ['l1'], owner_id: 'u_a' }];
    expect(transferCascadeRelations(engine, 'lead').map((c) => c.object)).toEqual(['lead_task']);
    const err = await refusalOf(changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_tag', field: 'lead' }],
    }));
    expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    expect(engine.calls.some((c) => c.op === 'update')).toBe(false);
    expect(ownersOf(engine, 'lead_tag')).toEqual({ g1: 'u_a' });
    // The control: the same field single-valued is offered.
    const single = Object.assign(fakeEngine(), {
      getConfigs: () => ({ ...SCHEMAS, lead_tag: { ...multi, fields: { ...multi.fields, lead: { ...multi.fields.lead, multiple: false } } } }),
    });
    expect(transferCascadeRelations(single, 'lead').map((c) => c.object)).toEqual(['lead_task', 'lead_tag']);
  });

  it('a relationship whose child rows cannot be read is reported as readFailure, and none of its rows is written', async () => {
    const engine = fakeEngine();
    const find = engine.find.bind(engine);
    engine.find = async (object, q) => {
      if (object === 'lead_task') throw Object.assign(new Error('the child read failed'), { code: 'DRIVER_UNAVAILABLE', status: 503 });
      return find(object, q);
    };
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    // The parent's own move stands; the relationship reports its failed read.
    expect(result.ownerId).toBe('u_next');
    expect(engine.tables.lead!.find((r) => r.id === 'l1')!.owner_id).toBe('u_next');
    expect(result.cascade).toHaveLength(1);
    expect(result.cascade![0]).toMatchObject({ updated: 0, failed: 0, failures: [], remaining: 0 });
    expect(result.cascade![0]!.readFailure?.code).toBe('DRIVER_UNAVAILABLE');
    expect(engine.calls.filter((c) => c.op === 'update' && c.object === 'lead_task')).toEqual([]);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_a', t2: 'u_b', t3: 'u_a', t4: 'u_b' });
  });

  it('a record that sat in a queue (no previous owner) cascades nothing: a child with no owner stays untouched', async () => {
    const engine = fakeEngine();
    engine.tables.lead!.push({ id: 'l4', owner_id: null, queue: 'triage' });
    engine.tables.lead_task!.push({ id: 't5', lead: 'l4', owner_id: null });
    const result = await changeRecordOwner(engine, 'lead', 'l4', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(result.ownerId).toBe('u_next');
    expect(result.cascade).toEqual([{ object: 'lead_task', field: 'lead', updated: 0, failed: 0, failures: [], remaining: 0 }]);
    expect(ownersOf(engine, 'lead_task')).toMatchObject({ t5: null });
    expect(engine.calls.filter((c) => c.object === 'lead_task')).toEqual([]);
  });

  it('the bulk form reads each relationship once per previous owner, the moved records that shared one read together', async () => {
    const engine = fakeEngine();
    engine.tables.lead_task!.push({ id: 't5', lead: 'l3', owner_id: 'u_a' });
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2', 'l3'], { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(report.cascade).toEqual([{ object: 'lead_task', field: 'lead', updated: 4, failed: 0, failures: [], remaining: 0 }]);
    // l1 and l3 were u_a's: one read for both. l2 was u_b's: one read.
    expect(engine.calls.filter((c) => c.op === 'find' && c.object === 'lead_task').map((c) => c.where)).toEqual([
      { lead: { $in: ['l1', 'l3'] }, owner_id: 'u_a' },
      { lead: 'l2', owner_id: 'u_b' },
    ]);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_next', t2: 'u_b', t3: 'u_next', t4: 'u_next', t5: 'u_next' });
  });

  it('the row cap holds across a grouped read: rows past it are counted in remaining, the refused ones not twice', async () => {
    const engine = fakeEngine({ refuse: (id) => (id === 't1' ? transferDenied() : undefined) });
    engine.tables.lead_task!.push({ id: 't5', lead: 'l3', owner_id: 'u_a' });
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l3'], { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
      rowCap: 2,
    });
    // u_a's rows under l1 and l3: t1 (refused), t3, t5. The cap of 2 tries t1
    // and t3; t5 is left and counted; t1 is listed as refused, not counted.
    expect(report.cascade![0]).toMatchObject({ updated: 1, failed: 1, remaining: 1 });
    expect(report.cascade![0]!.failures.map((f) => f.id)).toEqual(['t1']);
    expect(ownersOf(engine, 'lead_task')).toMatchObject({ t1: 'u_a', t3: 'u_next', t5: 'u_a' });
  });

  it('a child whose owner_id is locked is listed FIELD_NOT_ACCESSIBLE, keeps its owner, is not counted moved, and is named in no notice', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    engine.tables.lead_task!.find((r) => r.id === 't3')!.status = 'closed';
    const messaging = { emit: vi.fn(async () => SENT) };
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }], notify: true, messaging,
    });
    // The parent's move stands; the locked child is the cascade's failure, its sibling moved.
    expect(result).toMatchObject({ ownerId: 'u_next', notified: true });
    expect(engine.tables.lead!.find((r) => r.id === 'l1')!.owner_id).toBe('u_next');
    expect(result.cascade).toHaveLength(1);
    expect(result.cascade![0]).toMatchObject({ updated: 1, failed: 1, remaining: 0 });
    expect(result.cascade![0]!.failures.map((f) => [f.id, f.code])).toEqual([['t3', 'FIELD_NOT_ACCESSIBLE']]);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_next', t2: 'u_b', t3: 'u_a', t4: 'u_b' });
    // Every child write passed the strict option, as the parent's did.
    const writes = engine.calls.filter((c) => c.op === 'update');
    expect(writes.map((w) => w.object)).toEqual(['lead', 'lead_task', 'lead_task']);
    expect(engine.strictWrites).toEqual([true, true, true]);
    // The one notice names the parent only.
    expect(messaging.emit).toHaveBeenCalledTimes(1);
    expect((messaging.emit.mock.calls[0] as any[])[0].payload.recordIds).toEqual(['l1']);
  });

  it('bulk: a locked child is the cascade\'s failure and its siblings move', async () => {
    const engine = fakeEngine({ locked: lockedWhenClosed() });
    engine.tables.lead_task!.find((r) => r.id === 't1')!.status = 'closed';
    const report = await changeRecordsOwner(engine, 'lead', ['l1', 'l2'], { ownerId: 'u_next' }, CALLER, {
      cascade: [{ object: 'lead_task', field: 'lead' }],
    });
    expect(report).toMatchObject({ updated: 2, failed: 0 });
    expect(report.cascade![0]).toMatchObject({ updated: 2, failed: 1, remaining: 0 });
    expect(report.cascade![0]!.failures.map((f) => [f.id, f.code])).toEqual([['t1', 'FIELD_NOT_ACCESSIBLE']]);
    expect(ownersOf(engine, 'lead_task')).toEqual({ t1: 'u_a', t2: 'u_b', t3: 'u_next', t4: 'u_next' });
  });

  it('a request that names no cascade answers no cascade member and reads no previous owner', async () => {
    const engine = fakeEngine();
    const result = await changeRecordOwner(engine, 'lead', 'l1', { ownerId: 'u_next' }, CALLER);
    expect('cascade' in result).toBe(false);
    expect(engine.calls.some((c) => c.op === 'find' && c.object === 'lead')).toBe(false);
    expect(ownersOf(engine, 'lead_task')).toMatchObject({ t1: 'u_a' });
  });
});

/**
 * [#39650] The topic as the messaging service's topic registry describes it
 * (ruling 7409753977 on #39412): every text a key of this package's catalog
 * entries with the English entry as its fallback, and the declared variables
 * exactly the payload members the notice is sent with. The rendering of each
 * member through the template grammar, and the texts in every shipped
 * language, are pinned where the catalog and the grammar live
 * (`@objectstack/service-messaging`, `change-owner-notification-topic.test.ts`).
 */
describe('[#39650] the Change Owner topic descriptor', () => {
  const texts = [
    CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.label,
    CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.description,
    ...CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.variables.map((v) => v.description),
  ];

  it('keys every text to a catalog entry, its fallback the English entry', () => {
    expect(CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.topic).toBe(CHANGE_OWNER_NOTIFICATION_TOPIC);
    for (const text of texts) {
      const id = text.key.replace(/^messages\./, '') as keyof typeof CHANGE_OWNER_NOTIFICATION_TEXT;
      expect(text.key).toBe(`messages.${id}`);
      expect(text.fallback).toBe(CHANGE_OWNER_NOTIFICATION_TEXT[id]);
    }
    expect(new Set(texts.map((t) => t.key)).size).toBe(texts.length);
  });

  it('declares exactly the payload members the single and the bulk notice send', async () => {
    const declared = CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.variables.map((v) => v.name).sort();
    const messaging = { emit: vi.fn(async () => SENT) };
    await changeRecordOwner(fakeEngine(), 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    await changeRecordsOwner(fakeEngine(), 'lead', ['l1', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
    expect(messaging.emit).toHaveBeenCalledTimes(2);
    for (const [input] of messaging.emit.mock.calls as unknown as Array<[{ payload: Record<string, unknown> }]>) {
      expect(Object.keys(input.payload).sort()).toEqual(declared);
    }
  });
});
