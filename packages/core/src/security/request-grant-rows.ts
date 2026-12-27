// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The request's grant rows: one inbound request reads the rows a person's
 * grants are resolved from ONCE, however many resolutions inside it ask.
 *
 * ## Why one request asks several times
 *
 * `resolveUserAuthzGrants` is the one authority on what a person may do, so
 * every part of a request that needs the answer calls it: the identity step,
 * the run context of each `runAs: 'user'` flow a write starts, an approval's
 * check of the person acting, the recipient of its notice, the search for an
 * organization's administrators. Each call read the same rows again. One
 * approval submitted on a small organization made 37 such reads, and 26 of
 * them repeated a read the request had made already; on a hosted database each
 * is a round trip, one after another.
 *
 * ## What is held: rows, never verdicts
 *
 * The entry is the answer of ONE read (object, filter, columns, order, bound).
 * Every resolution still runs in full on those rows: the organization rule,
 * the validity windows against its own clock, the switched-off sets, the
 * catalog's definitions, the standing anchors, the caller's own seeds. So the
 * hold changes how often a row is read and nothing about what it means, and a
 * grant that lapses in the middle of a request lapses there.
 *
 * That is also why a resolution that asks for a fresh ENVELOPE
 * (`bypassGrantsCache`) may take rows from here. The bypass keeps a run or an
 * explanation from being answered by an envelope another request left behind;
 * nothing here comes from another request, and a run that outlives its request
 * finds the scope closed.
 *
 * ## The scope: one inbound request, never longer
 *
 * The transport opens it ({@link withRequestGrantRows}) and it closes when the
 * request has answered. It is an `AsyncLocalStorage` store, so interleaved
 * requests each see their own, a request served in process from inside another
 * gets one of its own, and work that outlives the request (a detached hook, a
 * timer, a stream's body) reads for itself. ⛔ This is not a cache and must not
 * become one: no row survives the request. Outside a scope (boot, a job, a
 * transport that opens none) every read is issued, as before.
 *
 * ## When a held row is served: only while a fresh read would agree
 *
 *  - **No write to a grant object has started or stayed in flight on the engine
 *    since the read opened**: {@link GRANTS_CACHE_WATCHED_OBJECTS},
 *    the objects these reads read. Any such write, by this request or another,
 *    to any row, drops everything held; so does every non-write bump of the
 *    engine's epoch, a peer's hint among them. A hook that runs inside such a
 *    write finds it in flight and reads for itself.
 *  - **A write in a transaction is in flight until the transaction ends.** A
 *    read outside it answers the rows before the write until the commit, so
 *    nothing is held on the engine from the write to the commit or rollback.
 *  - **Never across a transaction that wrote one.** Such a transaction reads
 *    its own uncommitted rows, so it is served nothing and stores nothing. Rows any other transaction read are
 *    served inside that transaction only, because its snapshot may be older
 *    than the request's.
 *  - **Not older than {@link MAX_HELD_MS}.** A write by another process is not
 *    seen here. It is seen by the next request, and by a request that runs for
 *    minutes (an import) within that bound.
 *  - **A failed read is not remembered.**
 *
 * The Default Organization is not read through here. Its own memo
 * (`memoisedDefaultOrganizationId`) answers it, and every `sys_organization`
 * write retires that; a hold here would outlive it.
 *
 * An engine without the write epoch or without `registerMiddleware`, and one
 * whose write observer is younger than the scope (a write already in flight
 * would have passed it by), hold nothing.
 *
 * ⚠️ What the observer cannot see: the end of a transaction the engine did not
 * open (one begun on the driver itself). Its write counts as over when the
 * statement lands, so a row read between that and its commit may be served
 * until the request ends or the bound passes.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

import { grantWriteMark, grantWritesQuietSince, observerClock, type GrantWriteMark } from './request-grants-memo.js';

/** The longest a row is served after its read opened, whatever the request still does. */
export const MAX_HELD_MS = 30_000;

interface HeldRows {
  rows: readonly any[];
  mark: GrantWriteMark;
  openedAtMs: number;
}

/**
 * [#45653] The inbound request the running code belongs to, as the layers below
 * the transport may know it. The object is the request's identity: one per
 * request, and never one a caller passes on.
 */
export interface InboundRequest {
  /** When it arrived, on the clock of `performance.now()`. */
  readonly arrivedAt: number;
}

interface RequestGrantRowsScope {
  /** False once the request has answered. */
  open: boolean;
  request: InboundRequest;
  /** {@link observerClock} when the scope opened. */
  openedAt: number;
  /** Outer key: the engine, or the open transaction the rows were read in. Inner key: the read. */
  held: WeakMap<object, Map<string, HeldRows>>;
}

const scopeStorage = new AsyncLocalStorage<RequestGrantRowsScope>();

/**
 * [#45653] The request the caller runs for, or `undefined` outside one and once
 * it has answered. A request served in process from inside another is a part of
 * the outer one, so both answer the outer one's.
 */
export function currentInboundRequest(): InboundRequest | undefined {
  const scope = scopeStorage.getStore();
  return scope?.open ? scope.request : undefined;
}

/**
 * Run `fn`, one inbound request, inside a scope of its own, and close the scope
 * when it settles.
 */
export async function withRequestGrantRows<T>(fn: () => Promise<T>): Promise<T> {
  const request = currentInboundRequest() ?? { arrivedAt: performance.now() };
  const scope: RequestGrantRowsScope = { open: true, request, openedAt: observerClock(), held: new WeakMap() };
  try {
    return await scopeStorage.run(scope, fn);
  } finally {
    scope.open = false;
    scope.held = new WeakMap();
  }
}

const copyOf = (rows: readonly any[]): any[] => rows.map((row) => (row && typeof row === 'object' ? { ...row } : row));

/** What the request holds for the reads made on one engine where the caller runs, as of the moment it was asked. */
export interface GrantRowsHold {
  /** The rows an identical read of this request answered, while a fresh one would agree. */
  get(key: string): any[] | undefined;
  /** Hold what a read answered that opened after this hold was asked for. */
  put(key: string, rows: readonly any[]): void;
}

/**
 * The hold open for a read about to start on `ql`, or `undefined` where the
 * module docblock's rules allow none. `transaction` is the unit open on `ql`
 * where the caller runs, `undefined` outside one. ⛔ Asked for again before
 * each read: its mark must be older than the read.
 */
export function openGrantRowsHold(ql: any, transaction: unknown): GrantRowsHold | undefined {
  const scope = scopeStorage.getStore();
  if (!scope?.open) return undefined;
  const mark = grantWriteMark(ql, transaction, scope.openedAt);
  if (!mark) return undefined;
  // `grantWriteMark` answered, so an open transaction is an object.
  const own = (transaction ?? ql) as object;
  const now = Date.now();
  const live = (entry: HeldRows | undefined): entry is HeldRows =>
    !!entry
    && now >= entry.openedAtMs && now - entry.openedAtMs < MAX_HELD_MS
    && grantWritesQuietSince(ql, entry.mark);
  return {
    get(key) {
      for (const holder of own === ql ? [ql] : [own, ql]) {
        const entry = scope.held.get(holder)?.get(key);
        if (live(entry)) return copyOf(entry.rows);
      }
      return undefined;
    },
    put(key, rows) {
      if (!scope.open) return;
      let perHolder = scope.held.get(own);
      if (!perHolder) scope.held.set(own, (perHolder = new Map()));
      perHolder.set(key, { rows: copyOf(rows), mark, openedAtMs: now });
    },
  };
}
