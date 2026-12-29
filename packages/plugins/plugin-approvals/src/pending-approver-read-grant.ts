// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { admitsOrganizationRecord, currentInboundRequest, openTransactionOf } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { actingAddresses } from './approver-address.js';

/**
 * [#26180 · ruling 6429330267, letter A] The records a caller may READ because
 * an approval step waits on them.
 *
 * While an approval request is pending, each resolved PERSON on the current
 * step's slate, and the override holder, may read the one record the request is
 * about. The grant is derived from state this plugin already keeps — the slate
 * the open path resolved, mirrored into `sys_approval_approver` — so there is
 * no key to declare and nothing for an app to write. plugin-sharing ORs the
 * record ids this answers into its read filter beside the caller's record
 * shares, so every read door that composes the sharing filter serves them, and
 * `explain` names the request.
 *
 * ## Who
 *
 * - A PERSON on the slate: a slot naming the caller's user id or the email
 *   their own account carries — the two addresses `slateNamesAPerson`
 *   (`approver-address.ts`) calls a person. A `position:<p>` / `team:<t>`
 *   literal is an approver target that resolved to nobody when the step opened;
 *   it names no person, so it grants no one a read.
 * - The override holder (`isOverrideActor`, #3424): the administrator who may
 *   decide any pending request of their organization, so may read what it is
 *   about.
 *
 * ## Bounds
 *
 * - Read only: the answer feeds the READ filter alone. The write gates read
 *   `sys_record_share` access levels and never this.
 * - Only while pending: the index holds a request's rows only while it is
 *   pending (`syncApproverIndex` clears them when it leaves `pending`, and
 *   rewrites them on every slate change), and the request row is re-read with
 *   `status: 'pending'`. A step that resolves stops granting at the next read.
 * - Never across organizations (ADR-0105): both reads are fenced to the
 *   caller's active organization — an org-less caller reaches only org-less
 *   requests — and the platform admin's override, which crosses the wall to
 *   DECIDE, does not cross it to READ.
 * - Only to a member: who reads what a request is about is a current member of
 *   its organization (`admitsOrganizationRecord`, `@objectstack/core`), and a
 *   person who is a member of no organization is granted nothing.
 *
 * ## Cost
 *
 * The read path is hot, so the rows are held for the inbound request the reader
 * runs in (`currentInboundRequest`), per reader: the user, the organization
 * and whether they hold the override, which with the object are all the answer
 * depends on. Not per execution context: a hook or a flow that runs as the user
 * gets a context of its own each time, so one save of ten lines asked again for
 * every hook it ran (#45934). Outside a request (a job, work that outlives its
 * request) the rows are held for the one execution context. Nothing outlives
 * the request. A person's first read costs one `sys_user` read for the account
 * email and one indexed `sys_approval_approver` read; a caller on no slate
 * stops there, for every object of the request. A caller on a slate pays one
 * `sys_approval_request` read per object. The override holder pays one
 * `sys_approval_request` read per object. Never a read per row, and never one
 * per row WRITTEN, within the bound below. Inside a transaction (#46215) or an
 * inbound request (#46524) the first of these reads asks for every object at
 * once, where they fit {@link PENDING_APPROVER_READ_TOGETHER}.
 *
 * ## When a held answer is served: only while a fresh read would agree
 *
 * - **No write to an object it is read from** ({@link READ_FROM}) has started
 *   on the engine since the read opened, by this request or another, to any
 *   row. A decision, a reassignment, a recall and a changed account email are
 *   such writes. A write to anything else cannot change the answer and leaves
 *   it standing.
 * - **A write is in flight until the unit of work it ran in has ended.** Until
 *   the commit a reader outside the unit is answered the rows before the write,
 *   so from the write to the commit or rollback nothing is served and nothing
 *   is held, inside the unit or outside it.
 * - **Rows read inside a transaction are served inside that one only**: its
 *   snapshot may be older than the request's.
 * - **An epoch bump that is no write** (a peer's hint, a manual retirement)
 *   names no object, so it retires every answer.
 * - **Not older than {@link PENDING_APPROVER_READ_KEPT_MS}**, for a write this
 *   engine is not told of: a decision another process commits, or the end of a
 *   transaction the engine did not open.
 *
 * What is held is rows. Whether the caller is a member and whether they hold
 * the override is asked every time.
 *
 * An engine without the write epoch or without `registerMiddleware` holds
 * nothing.
 *
 * A failed read is never held and is rethrown: the caller (plugin-sharing)
 * fails closed and grants nothing.
 */

/** The `ApprovalEngine` member this module reads. */
export interface PendingApproverReadEngine {
  find(object: string, options?: any): Promise<any[]>;
}

/** What the service hands this module: its engine and two of its own answers. */
export interface PendingApproverReadDeps {
  engine: PendingApproverReadEngine;
  /** `ApprovalService.isOverrideActor`, asked with the caller's active organization. */
  isOverrideActor(context: ExecutionContext, organizationId: string | null): boolean;
  /** The email the caller's own account carries (`ApprovalService.callerAccountEmail`). */
  accountEmail(userId: string): Promise<string | null>;
  logger?: { warn?: (msg: string, meta?: unknown) => void };
}

/** record id → the pending request ids that grant it, in the order read. */
export type PendingApproverReadGrants = ReadonlyMap<string, readonly string[]>;

const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/**
 * The objects the answer is read from: the request, its slate, and the account
 * whose email a slot may name. ⛔ A read added to this module adds its object
 * here, or a write to it is served over.
 */
const READ_FROM: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_approval_approver', 'sys_user']);

/**
 * The engine operations that read. Every other one on a {@link READ_FROM}
 * object counts as a write, one this list has never heard of included.
 */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** How long a held answer is served, counted from the opening of its first read. */
export const PENDING_APPROVER_READ_KEPT_MS = 1_000;

/** The window of each probe; a pending queue lives far below it. */
export const PENDING_APPROVER_READ_CAP = 10_000;

/**
 * [#46215] The window of the one read that asks for every object at once
 * ({@link PendingApproverReadGrantSource.forObject}). An organization with more
 * pending requests is asked per object.
 */
export const PENDING_APPROVER_READ_TOGETHER = 1_000;

const NONE: PendingApproverReadGrants = new Map();

/** The state of the writes to {@link READ_FROM}, as of the opening of a read. */
interface WriteMark {
  readonly started: number;
  readonly nonWriteBumps: number;
}

/** One reader's rows in one request. Only an answer that was read is held. */
interface MemoEntry {
  readonly mark: WriteMark;
  readonly openedAt: number;
  /** The pending request ids naming the caller as a person; never set for the override holder. */
  slate?: readonly string[];
  byObject: Map<string, PendingApproverReadGrants>;
  /** `byObject` has every object with a pending request; `false` when they did not fit the window. */
  together?: boolean;
}

function grantsOf(rows: readonly any[]): PendingApproverReadGrants {
  const grants = new Map<string, string[]>();
  for (const row of rows) {
    if (row?.record_id == null || row?.id == null) continue;
    const recordId = String(row.record_id);
    const requests = grants.get(recordId) ?? [];
    requests.push(String(row.id));
    grants.set(recordId, requests);
  }
  return grants;
}

/** The caller's active organization, read as the service reads it everywhere else. */
function activeOrganization(context: ExecutionContext): string | null {
  const org = (context as any)?.organizationId ?? context?.tenantId ?? null;
  return org == null || String(org) === '' ? null : String(org);
}

/** The organization fence both probes carry: the caller's organization, or org-less rows only. */
function organizationFence(org: string | null): Record<string, unknown> {
  return { organization_id: org ?? { $null: true } };
}

/** The engine seams the watch needs, feature-detected: a test double may carry none. */
interface WatchedEngine {
  registerMiddleware?(fn: (ctx: ObservedOperation, next: () => Promise<void>) => Promise<void>): void;
  runWhenOpenUnitSettles?(settled: () => void, transaction?: unknown): void;
  writeEpoch?: { subscribe?(listener: (epoch: number, reason: unknown) => void): unknown };
}

interface ObservedOperation {
  operation?: unknown;
  object?: unknown;
  context?: { transaction?: unknown } | null;
}

/** The writes one engine makes to {@link READ_FROM}, counted at the seam every engine write passes. */
class ReadFromWrites {
  private started = 0;
  /** Of `started`, those that are over: landed or failed, and their unit of work ended. */
  private settled = 0;
  private nonWriteBumps = 0;

  private constructor() {}

  /** Watch `engine`, or answer `undefined` for one whose writes cannot be watched. */
  static watch(engine: unknown): ReadFromWrites | undefined {
    const seams = engine as WatchedEngine | null | undefined;
    if (typeof seams?.registerMiddleware !== 'function' || typeof seams.writeEpoch?.subscribe !== 'function') {
      return undefined;
    }
    const writes = new ReadFromWrites();
    // ⛔ Registered for every object, never with `{ object }`: a registration
    // keyed to an object declares a gate on it (`hasObjectMiddleware`), and the
    // analytics path stops serving it with native SQL.
    seams.registerMiddleware(async (ctx, next) => {
      if (!READ_FROM.has(String(ctx?.object)) || READ_OPERATIONS.has(String(ctx?.operation))) return next();
      writes.started += 1;
      const settle = () => { writes.settled += 1; };
      try {
        await next();
      } finally {
        if (typeof seams.runWhenOpenUnitSettles === 'function') {
          seams.runWhenOpenUnitSettles(settle, ctx.context?.transaction);
        } else settle();
      }
    });
    seams.writeEpoch.subscribe((_epoch, reason) => {
      if (reason !== 'write') writes.nonWriteBumps += 1;
    });
    return writes;
  }

  /** The mark of a read about to open, or `undefined` while a write is in flight. */
  mark(): WriteMark | undefined {
    if (this.started !== this.settled) return undefined;
    return { started: this.started, nonWriteBumps: this.nonWriteBumps };
  }

  /** Has no write started, and no bump that names no object come, since `mark`? */
  quietSince(mark: WriteMark): boolean {
    return this.started === mark.started && this.nonWriteBumps === mark.nonWriteBumps;
  }
}

export class PendingApproverReadGrantSource {
  /**
   * Outer key: the engine, or the open transaction the rows were read in. Then
   * the inbound request (outside one, the execution context), then the reader.
   */
  private readonly memo = new WeakMap<object, WeakMap<object, Map<string, MemoEntry>>>();
  private readonly writes: ReadFromWrites | undefined;

  constructor(private readonly deps: PendingApproverReadDeps) {
    this.writes = ReadFromWrites.watch(deps.engine);
  }

  /** The record ids of `object` the caller may read through a pending approval step. */
  async forObject(object: string, context: ExecutionContext): Promise<PendingApproverReadGrants> {
    // A system context never reaches here: the sharing filter bypasses it.
    if (!object || !context) return NONE;
    const userId = context.userId != null ? String(context.userId) : '';
    if (!userId) return NONE;
    const org = activeOrganization(context);
    if (!admitsOrganizationRecord(context, org)) return NONE;
    const override = this.deps.isOverrideActor(context, org);

    const { own, live } = this.entriesFor(context, JSON.stringify([userId, org, override]));
    for (const entry of live) {
      const held = entry.byObject.get(object) ?? (entry.together ? NONE : undefined);
      if (held) return held;
    }
    // A failed read rejects before anything is held: the next read asks again.
    let slate: readonly string[] | null = null;
    if (!override) {
      slate = live.find((entry) => entry.slate)?.slate ?? await this.slateRequestIds(userId, org);
      if (own) own.slate = slate;
    }
    // [#46215] Inside a transaction each read is one more round trip while the
    // save holds its locks, so the first object asked about asks for all.
    // [#46524] Inside an inbound request as well: one call reads several
    // objects, and each of them was one more round trip.
    const asksForAll = openTransactionOf(this.deps.engine) !== undefined || currentInboundRequest() !== undefined;
    if (own && asksForAll && live.every((entry) => entry.together === undefined)) {
      const all = await this.computeTogether(org, slate);
      own.together = all !== undefined;
      if (all) {
        for (const [name, grants] of all) own.byObject.set(name, grants);
        return all.get(object) ?? NONE;
      }
    }
    const grants = await this.compute(object, org, slate);
    own?.byObject.set(object, grants);
    return grants;
  }

  /**
   * The entries that may answer this reader where the caller runs, and the
   * one a read made now is held in: the open transaction's, else the engine's.
   * None where nothing may be reused. Asked before the read opens, so a write
   * that overtakes the read retires what the read is held in.
   */
  private entriesFor(context: ExecutionContext, reader: string): { own?: MemoEntry; live: MemoEntry[] } {
    const mark = this.writes?.mark();
    const transaction = openTransactionOf(this.deps.engine) ?? undefined;
    const holder = transaction ?? this.deps.engine;
    // A handle that cannot be told from another names no transaction.
    if (!mark || (typeof holder !== 'object' && typeof holder !== 'function')) return { live: [] };
    const scope = currentInboundRequest() ?? context;
    const now = performance.now();
    const liveIn = (key: object): MemoEntry | undefined => {
      const entry = this.memo.get(key)?.get(scope)?.get(reader);
      return entry && now - entry.openedAt < PENDING_APPROVER_READ_KEPT_MS
        && this.writes?.quietSince(entry.mark) ? entry : undefined;
    };
    let own = liveIn(holder);
    if (!own) {
      own = { mark, openedAt: now, byObject: new Map() };
      const perScope = this.memo.get(holder) ?? new WeakMap<object, Map<string, MemoEntry>>();
      const perReader = perScope.get(scope) ?? new Map<string, MemoEntry>();
      perReader.set(reader, own);
      perScope.set(scope, perReader);
      this.memo.set(holder, perScope);
    }
    const outside = transaction === undefined ? undefined : liveIn(this.deps.engine);
    return { own, live: outside ? [own, outside] : [own] };
  }

  /** `slate` is the caller's pending request ids, `null` for the override holder. */
  private async compute(
    object: string,
    org: string | null,
    slate: readonly string[] | null,
  ): Promise<PendingApproverReadGrants> {
    if (slate !== null && slate.length === 0) return NONE;

    const list = await this.pending({ object_name: object }, org, slate, PENDING_APPROVER_READ_CAP);
    this.warnOnWindow(list.length, 'sys_approval_request');
    return grantsOf(list);
  }

  /** {@link compute} for every object at once, or `undefined` when they do not fit the window. */
  private async computeTogether(
    org: string | null,
    slate: readonly string[] | null,
  ): Promise<Map<string, PendingApproverReadGrants> | undefined> {
    if (slate !== null && slate.length === 0) return new Map();
    const list = await this.pending({}, org, slate, PENDING_APPROVER_READ_TOGETHER);
    if (list.length >= PENDING_APPROVER_READ_TOGETHER) return undefined;
    const rowsOf = new Map<string, any[]>();
    for (const row of list) {
      const name = String(row?.object_name ?? '');
      const own = rowsOf.get(name) ?? [];
      own.push(row);
      rowsOf.set(name, own);
    }
    return new Map([...rowsOf].map(([name, rows]) => [name, grantsOf(rows)]));
  }

  private async pending(
    of: { object_name?: string },
    org: string | null,
    slate: readonly string[] | null,
    limit: number,
  ): Promise<any[]> {
    const where: Record<string, unknown> = { ...of, status: 'pending', ...organizationFence(org) };
    if (slate !== null) where.id = slate.length === 1 ? slate[0] : { $in: [...slate] };
    const rows = await this.deps.engine.find('sys_approval_request', {
      where,
      fields: of.object_name === undefined ? ['id', 'object_name', 'record_id'] : ['id', 'record_id'],
      limit,
      context: SYSTEM_CTX,
    });
    return Array.isArray(rows) ? rows : [];
  }

  /**
   * The pending requests whose slate names the caller as a person. One indexed
   * read, the same one "My Pending" makes, on the person addresses only. Never
   * asked for the override holder, whose reach is every pending request of
   * their organization.
   */
  private async slateRequestIds(userId: string, org: string | null): Promise<readonly string[]> {
    // The caller's acting addresses with no positions: the user id and the
    // account email, the two `slateNamesAPerson` calls a person.
    const persons = actingAddresses({ userId, email: await this.deps.accountEmail(userId), positions: [] });
    const rows = await this.deps.engine.find('sys_approval_approver', {
      where: { approver: persons.length === 1 ? persons[0] : { $in: persons }, ...organizationFence(org) },
      fields: ['request_id'],
      limit: PENDING_APPROVER_READ_CAP,
      context: SYSTEM_CTX,
    });
    const list: any[] = Array.isArray(rows) ? rows : [];
    this.warnOnWindow(list.length, 'sys_approval_approver');
    return [...new Set(list.map((r) => String(r?.request_id ?? '')).filter(Boolean))];
  }

  private warnOnWindow(count: number, table: string): void {
    if (count < PENDING_APPROVER_READ_CAP) return;
    this.deps.logger?.warn?.(
      `[approvals] the pending approver's record-read probe on '${table}' hit its window — some records a pending `
        + 'approver may read are not granted on this read',
      { cap: PENDING_APPROVER_READ_CAP, table },
    );
  }
}
