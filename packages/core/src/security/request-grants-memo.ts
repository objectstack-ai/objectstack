// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The request-scoped grants memo — one {@link resolveAuthzContext} call
 * resolves a principal's grants ONCE, however many readers inside it ask.
 *
 * ## Why a resolution is asked for twice inside one request
 *
 * `resolveAuthzContext` learns WHO the caller is by calling the transport's
 * `getSession`. Against `@objectstack/plugin-auth` that call runs better-auth's
 * `getSession` endpoint, whose `customSession` hook builds the session
 * payload's `positions[]` / `isPlatformAdmin` by asking
 * `resolveUserAuthzGrants` — the one authority, on purpose (a second
 * derivation there is the drift `resolve-authz-context.ts` exists to end).
 * `resolveAuthzContext` then resolves the same principal's grants AGAIN, with
 * the same arguments, to build the request's envelope. Nothing is written
 * between the two on a healthy request, so the second resolution re-issues
 * every grant read of the first and gets the same rows back. Measured
 * downstream on a hosted composition: 16 of the 23 serial tenant-DB round
 * trips an authenticated request makes before its handler were these two
 * resolutions, eight each.
 *
 * ## The scope — one `resolveAuthzContext` call, never longer
 *
 * `resolveAuthzContext` opens a scope ({@link withRequestGrantsMemo}) around its
 * whole body, the `getSession` call included, so the hook's resolution and the
 * resolver's own run inside the SAME scope; `resolveUserAuthzGrants` consults
 * it ({@link openRequestGrantsMemo}). The scope is an `AsyncLocalStorage`
 * store, so two requests interleaving across their awaits each see only their
 * own, and it is CLOSED when `resolveAuthzContext` settles: a continuation that
 * outlives the resolution (a background task the session read started) reads
 * nothing and stores nothing. No envelope survives the request — ⛔ this is not
 * a cache and must not become one; the cross-request cache is
 * `resolve-user-grants-cache.ts`, behind its own ruled default-off switch. The
 * only module-level state is the per-engine write observer below, with its
 * counters and the handles of the transactions that wrote a grant, and a clock
 * that orders registrations: no grant data.
 *
 * The rest of an inbound request, after this call settled, shares the ROWS the
 * grants are resolved from and no envelope: `request-grant-rows.ts`, a hold of
 * its own that reads this module's observer.
 *
 * A host whose async context does not propagate (WebContainer's
 * `node:async_hooks`) simply finds no scope, and every resolution is fresh —
 * the behaviour before this module existed.
 *
 * ## What an entry answers for — it is served only when a fresh read would agree
 *
 *  - **Same call.** The key is the `resolveUserAuthzGrants` arguments that
 *    shape the answer — user, tenant, seed email, seed permissions — spelled as
 *    the cross-request cache spells them, so a different organization (the
 *    session arm's claim-drop re-resolution), a different seed or a different
 *    user is a different entry, and the engine (`ql`) is the outer key. Seeds
 *    are part of the key because they are part of the answer (see
 *    `resolve-user-grants-cache.ts`, "Keying").
 *  - **No write has landed, or is landing, since the resolution opened** —
 *    on any object but `sys_session` (below). Three signals, all read when
 *    the resolution OPENS (before its first read) and again when the entry is
 *    looked up:
 *      1. The engine's write epoch. The engine bumps it when a write STARTS,
 *         ahead of its middleware chain (and for non-write reasons: a declared
 *         permission set, a peer's hint). It says nothing about when a write
 *         LANDS, so on its own it would serve an entry read while a write that
 *         had already bumped was still in flight, after that write landed.
 *      2. The engine write observer: a middleware this module registers on
 *         first sight of an engine, counting every write that enters it and,
 *         in a `finally` around `next()`, every write whose driver step has
 *         settled. The driver step runs INSIDE that `next()`, so a write cannot
 *         be EXECUTED at the driver without first moving `started`, and cannot
 *         finish executing without moving `completed`. The observer sees
 *         statement execution, not commit visibility: on an
 *         `engine.transaction()` the rows become visible to other connections
 *         only at the driver COMMIT, outside every chain (residuals below).
 *      3. The epoch's non-`write` bumps, counted by a subscription the
 *         observer takes on the same first sight, so a bump that carries no
 *         object can never be mistaken for a `sys_session` write.
 *    An entry is served only when no non-`write` bump has happened, the
 *    observer's counts of writes to every object but `sys_session` read what
 *    they read at the open with none of those writes inside it, AND every
 *    epoch bump since the open is a `sys_session` write the observer has seen
 *    enter. So a write that started before the open and lands after it, one
 *    that starts after it, and one still in flight at the lookup all make
 *    step 2 read afresh. A `ql` without the epoch seam or without
 *    `registerMiddleware` declines entirely: an answer whose staleness cannot
 *    be observed is not served, not even for milliseconds.
 *  - **A `sys_session` write is not a grants write** (ADR-0127 D8). The
 *    envelope reads nothing from `sys_session`, and the session read itself
 *    writes it inside the request: `enforceSessionControls` stamps
 *    `last_activity_at` once a minute per active session, on every deployment,
 *    between the hook's resolution and step 2. Counted as a write, that
 *    heartbeat sent step 2 of the request carrying it, and of every request
 *    resolving beside it on the engine, to read afresh — each of those
 *    requests resolved its caller twice after any pause past a minute. This is
 *    D8's general rule (a watched object with a background write cadence
 *    converts a cache into a non-cache), applied to this memo as the
 *    cross-request cache applies it (`GRANTS_CACHE_WATCHED_OBJECTS` leaves
 *    `sys_session` out). ⛔ The exclusion is this memo's alone: the write mark
 *    `request-session-read.ts` reads ({@link engineWriteMark}) still counts
 *    every write, `sys_session` included, because that memo serves the session
 *    row itself.
 *  - **No validity boundary in between.** An ADR-0091 window flips with no
 *    write at all, so an entry is served only to a call whose clock lies in
 *    `[resolvedAt, nextBoundary)` — the interval on which every `isGrantActive`
 *    verdict the resolution made is unchanged.
 *  - **Bypass is bypass.** A `bypassGrantsCache` caller reads nothing from the
 *    memo and writes nothing into it, exactly as it treats the grants cache.
 *  - **Failures are not remembered.** Only a resolution that completed is
 *    stored; a read that threw (`AuthzStoreUnavailableError`) leaves the next
 *    caller to issue its own reads, as before.
 *
 * Served values are clones — the hook puts its `positions` array into the
 * session payload and the resolver puts its own into the request context, and
 * downstream code may mutate either; the two must never alias.
 *
 * ⚠️ What the observer cannot see, stated exactly. The engine snapshots its
 * middleware list when a write starts, so a write that STARTED before the
 * observer was registered on that engine never passes it. The observer is
 * registered at the entry of the first `resolveAuthzContext` call that names
 * the engine (and on first sight of any other engine a resolution reads), and
 * the scope that registers it stores nothing for that engine — that request
 * reads twice. What stays open is narrower: a write that began before that
 * first call and is still in flight when a LATER request's resolution opens,
 * landing between that resolution and its step 2. It is invisible to the
 * epoch (it bumped before) and to the observer (it never enters it). Writes
 * from another process are invisible here too: their rows are read as of the
 * first resolution, a few milliseconds earlier than the second used to read
 * them — the same answer a write committing just after the second read always
 * got.
 *
 * The same holds for a write executed on an `engine.transaction()` whose
 * COMMIT lands between the first resolution and step 2. Its statements pass
 * the observer, which settles per statement, but the rows become visible only
 * at the driver commit, which runs outside every middleware chain. The window
 * is that one commit round trip after the transaction's last statement. It is
 * reachable on driver-sql deployments (SCIM through the better-auth adapter,
 * REST `/batch`), and not on the Turso remote face, which declares
 * `transactionsUnsupported` and so opens no transaction. The answer is the
 * out-of-process one: that request is authorised as of the first resolution,
 * and the next request reads fresh. Closing it engine-side (an objectql epoch
 * bump after an owned transaction's commit) is out of scope here.
 *
 * The cost: on an engine with a concurrent write to any object but
 * `sys_session`, step 2 reads afresh. That includes a session read that
 * writes such an object inside the request (the first request on a fresh auth
 * instance generates its signing key) — the safe direction, with no saving on
 * that request. A `sys_session` write that bumped the epoch before a
 * resolution opened and entered the observer after it also sends that
 * resolution's step 2 to read afresh (the bump is not one the open counted).
 */

import { AsyncLocalStorage } from 'node:async_hooks';

import { SystemObjectName } from '@objectstack/spec/system';

import type { ResolveUserAuthzGrantsOptions, UserAuthzGrants } from './resolve-authz-context.js';
import { isWeakKey, openTransactionOf } from './open-transaction.js';
import { GRANTS_CACHE_WATCHED_OBJECTS } from './resolve-user-grants-cache.js';

// ── The engine write observer ────────────────────────────────────────────────

/**
 * Per-engine write counters, advanced by {@link observeEngineWrites}'s
 * middleware. `started - completed` is the number of writes inside the
 * observer right now.
 */
interface EngineWriteObserver {
  started: number;
  completed: number;
  /** Of `started`, the writes to an object the grants memo does not watch ({@link GRANTS_MEMO_UNWATCHED_OBJECTS}). */
  unwatchedStarted: number;
  /** Of `completed`, the writes to an object the grants memo does not watch. */
  unwatchedCompleted: number;
  /** Of `started`, the writes to an object a person's grants are read from ({@link GRANTS_CACHE_WATCHED_OBJECTS}). */
  grantStarted: number;
  /** Of `grantStarted`, the writes that are over: landed, and their unit of work ended ({@link whenUnitSettles}). */
  grantCompleted: number;
  /** The open transactions with such a write, from its start: what one reads may roll back. */
  readonly grantWriters: WeakSet<object>;
  /** The engine epoch's bumps for a reason other than `'write'`, counted since registration. */
  nonWriteBumps: number;
  /** {@link observerClock} at registration, advanced by it. */
  readonly attachedAt: number;
}

/** Orders observer registrations against the request scopes of `request-grant-rows.ts`. */
let clock = 0;

/** The current reading: an observer registered after it was taken has a higher `attachedAt`. */
export const observerClock = (): number => clock;

/**
 * Keyed on the engine instance: two engines in one process never share
 * counters, and a dropped engine takes its counters with it. `null` records an
 * engine whose middleware registration THREW — poisoned, never memoised
 * behind, as the grants cache poisons a half-wired seam.
 */
const engineWriteObservers = new WeakMap<object, EngineWriteObserver | null>();

/**
 * The engine operations that read. Everything else the chain runs is counted
 * as a write — including an operation this list has never heard of, so a new
 * write verb is observed by default (the safe direction: a new READ verb would
 * only cost a declined memo while one is in flight). The engine's own epoch
 * advances for `insert` / `update` / `delete`.
 */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * [ADR-0127 D8] The objects whose writes the grants memo does not count —
 * `sys_session` alone. The envelope reads nothing from it, and its
 * `last_activity_at` heartbeat is written once a minute per active session
 * inside the very session read whose resolution step 2 would be served (see
 * the module doc). ⛔ Adding an object here needs the proof D8 asks for: the
 * envelope reads nothing from it. The write mark other memos read
 * ({@link engineWriteMark}) never consults this set.
 */
const GRANTS_MEMO_UNWATCHED_OBJECTS: ReadonlySet<string> = new Set([SystemObjectName.SESSION]);

interface EpochSubscribeSeam {
  writeEpoch?: { subscribe?: unknown } | null;
}

interface MiddlewareSeam {
  registerMiddleware?: unknown;
}

/** What the observer reads of a write's operation context. */
interface ObservedWrite {
  operation?: unknown;
  object?: unknown;
  context?: { transaction?: unknown } | null;
}

/**
 * Run `settled` once the write `ctx` describes is final: at once when no unit
 * of work was open, else when the unit it rode has committed or rolled back
 * (`ObjectQL.runWhenOpenUnitSettles`; a savepoint ends with the transaction
 * around it). Until the commit every other reader is answered the rows before
 * the write, so a row read in between is not one to keep.
 *
 * ⚠️ At once too for an engine without that seam, and for a transaction the
 * engine did not open and so is never told the end of.
 */
function whenUnitSettles(ql: object, ctx: ObservedWrite, settled: () => void): void {
  const seam = (ql as { runWhenOpenUnitSettles?: unknown }).runWhenOpenUnitSettles;
  if (typeof seam !== 'function') return settled();
  (seam as (settled: () => void, transaction?: unknown) => void).call(ql, settled, ctx?.context?.transaction);
}

/**
 * Fetch — and on first sight of an engine, register — the write observer.
 * Returns `{ observer, attachedNow }`, or `undefined` for an engine without
 * `registerMiddleware` and for one whose registration threw.
 */
function observeEngineWrites(ql: object): { observer: EngineWriteObserver; attachedNow: boolean } | undefined {
  const existing = engineWriteObservers.get(ql);
  if (existing !== undefined) return existing ? { observer: existing, attachedNow: false } : undefined;

  const register = (ql as MiddlewareSeam).registerMiddleware;
  if (typeof register !== 'function') return undefined;

  const observer: EngineWriteObserver = {
    started: 0, completed: 0, unwatchedStarted: 0, unwatchedCompleted: 0,
    grantStarted: 0, grantCompleted: 0, grantWriters: new WeakSet(), nonWriteBumps: 0, attachedAt: (clock += 1),
  };
  try {
    (register as (
      fn: (ctx: ObservedWrite, next: () => Promise<void>) => Promise<void>,
    ) => void).call(ql, async (ctx, next) => {
      const operation = ctx?.operation;
      if (typeof operation === 'string' && READ_OPERATIONS.has(operation)) return next();
      const object = ctx?.object;
      const unwatched = typeof object === 'string' && GRANTS_MEMO_UNWATCHED_OBJECTS.has(object);
      observer.started += 1;
      if (unwatched) observer.unwatchedStarted += 1;
      const writesGrants = typeof object === 'string' && GRANTS_CACHE_WATCHED_OBJECTS.has(object);
      if (writesGrants) {
        observer.grantStarted += 1;
        const transaction = openTransactionOf(ql);
        if (isWeakKey(transaction)) observer.grantWriters.add(transaction);
      }
      try {
        await next();
      } finally {
        observer.completed += 1;
        if (unwatched) observer.unwatchedCompleted += 1;
        if (writesGrants) whenUnitSettles(ql, ctx, () => { observer.grantCompleted += 1; });
      }
    });
    // A bump that carries no object — a declared permission set, a peer's
    // hint, a manual retirement — is counted on its own, so the grants memo
    // never reads it as one of the `sys_session` writes it lets through.
    const subscribe = (ql as EpochSubscribeSeam).writeEpoch?.subscribe;
    if (typeof subscribe === 'function') {
      (subscribe as (listener: (epoch: number, reason: unknown) => void) => unknown).call(
        (ql as EpochSubscribeSeam).writeEpoch,
        (_epoch, reason) => {
          if (reason !== 'write') observer.nonWriteBumps += 1;
        },
      );
    }
  } catch {
    engineWriteObservers.set(ql, null);
    return undefined;
  }
  engineWriteObservers.set(ql, observer);
  return { observer, attachedNow: true };
}

/**
 * One engine's write state, read before a request-scoped answer is read from
 * it: the engine's write epoch and its observer's two counters.
 */
export interface EngineWriteMark {
  readonly epoch: number;
  readonly started: number;
  readonly completed: number;
}

/**
 * The write state of `ql` right now, for another request-scoped memo
 * (`request-session-read.ts`) that serves an answer only while no write has
 * started, landed or stayed in flight on the engine since the answer was read.
 * `epochNow` is the engine's write epoch as `readWriteEpoch` reads it.
 *
 * `undefined` — the memo serves nothing — for a `ql` that is not an object or
 * carries no write epoch, and for an engine whose observer is not registered
 * yet or whose registration threw. ⛔ It never registers the observer: a write
 * already in flight at registration never passes it, so an engine first seen
 * here could not be watched; the first `resolveAuthzContext` that names the
 * engine registers it, as before.
 */
export function engineWriteMark(ql: unknown, epochNow: number | undefined): EngineWriteMark | undefined {
  if (!ql || typeof ql !== 'object' || epochNow === undefined) return undefined;
  const observer = engineWriteObservers.get(ql);
  if (!observer) return undefined;
  return { epoch: epochNow, started: observer.started, completed: observer.completed };
}

/**
 * Has no write started on `ql`, landed on it or stayed in flight inside its
 * observer since `mark` was read? Epoch and both counters unchanged, and no
 * write inside the observer — over EVERY write, `sys_session` included: the
 * grants memo's own test leaves `sys_session` out (ADR-0127 D8), this one
 * never does.
 */
export function engineWritesQuietSince(ql: object, mark: EngineWriteMark, epochNow: number | undefined): boolean {
  const observer = engineWriteObservers.get(ql);
  return !!observer
    && epochNow === mark.epoch
    && observer.started === mark.started
    && observer.completed === mark.completed
    && observer.started === observer.completed;
}

/**
 * The state of the grant objects' writes on one engine, read before a read of
 * their rows opens (`request-grant-rows.ts`).
 */
export interface GrantWriteMark {
  readonly grantStarted: number;
  readonly grantCompleted: number;
  readonly nonWriteBumps: number;
}

/**
 * The mark of a read about to open on `ql` inside `transaction` (`undefined`
 * outside one), or `undefined` where its rows may be neither served from a hold
 * nor put in one: an engine with no write observer, or with one registered
 * after `scopeOpenedAt` ({@link observerClock}), which a write already in
 * flight never passed; one with a write to a grant object in flight, or in a
 * unit of work that has not ended; and a transaction that wrote a grant object, or whose
 * handle cannot be told from another. ⛔ Like {@link engineWriteMark} it never
 * registers the observer.
 */
export function grantWriteMark(ql: unknown, transaction: unknown, scopeOpenedAt: number): GrantWriteMark | undefined {
  if (!ql || typeof ql !== 'object') return undefined;
  const observer = engineWriteObservers.get(ql);
  if (!observer || observer.attachedAt > scopeOpenedAt) return undefined;
  if (transaction !== undefined && (!isWeakKey(transaction) || observer.grantWriters.has(transaction))) return undefined;
  const { grantStarted, grantCompleted, nonWriteBumps } = observer;
  if (grantStarted !== grantCompleted) return undefined;
  return { grantStarted, grantCompleted, nonWriteBumps };
}

/**
 * Has no write to a grant object started on `ql` or stayed in flight since
 * `mark` was read, its unit of work included, and was there no epoch bump that
 * names no object?
 */
export function grantWritesQuietSince(ql: object, mark: GrantWriteMark): boolean {
  const observer = engineWriteObservers.get(ql);
  return !!observer
    && observer.grantStarted === mark.grantStarted
    && observer.grantCompleted === mark.grantCompleted
    && observer.grantStarted === observer.grantCompleted
    && observer.nonWriteBumps === mark.nonWriteBumps;
}

// ── The request scope ────────────────────────────────────────────────────────

interface RequestGrantsMemoEntry {
  /** A private clone of the resolved envelope. Never handed out directly. */
  value: UserAuthzGrants;
  /** The engine write epoch read when the resolution opened, before any read. */
  epochAtOpen: number;
  /** The observer's writes to watched objects that had started when the resolution opened. */
  watchedStartedAtOpen: number;
  /** The observer's writes to watched objects that had completed when the resolution opened. */
  watchedCompletedAtOpen: number;
  /** The observer's `unwatchedStarted` when the resolution opened. */
  unwatchedStartedAtOpen: number;
  /** The observer's `nonWriteBumps` when the resolution opened. */
  nonWriteBumpsAtOpen: number;
  /** The clock every `isGrantActive` verdict of the resolution was taken at. */
  resolvedAtMs: number;
  /** The earliest validity boundary after `resolvedAtMs`, if any row has one. */
  nextBoundaryMs: number | undefined;
}

interface RequestGrantsMemoScope {
  /** False once the owning `resolveAuthzContext` call has settled. */
  open: boolean;
  /** Outer key: the engine. Inner key: {@link memoKey}. */
  entries: WeakMap<object, Map<string, RequestGrantsMemoEntry>>;
  /**
   * Engines whose observer THIS scope registered. A write already in flight at
   * registration never passes the observer, so this scope stores nothing for
   * them.
   */
  attachedHere: WeakSet<object>;
}

const scopeStorage = new AsyncLocalStorage<RequestGrantsMemoScope>();

/**
 * Run `fn` — one `resolveAuthzContext` body — inside a fresh memo scope, and
 * close the scope when it settles. Nested calls each get their own scope.
 * `ql` is the engine the body resolves against (`undefined` when it carries no
 * write epoch, so the memo can never serve there); its write observer is
 * registered here, before any read, when this is the first call to name it.
 */
export async function withRequestGrantsMemo<T>(ql: unknown, fn: () => Promise<T>): Promise<T> {
  const scope: RequestGrantsMemoScope = { open: true, entries: new WeakMap(), attachedHere: new WeakSet() };
  if (ql && typeof ql === 'object' && observeEngineWrites(ql)?.attachedNow) scope.attachedHere.add(ql);
  try {
    return await scopeStorage.run(scope, fn);
  } finally {
    scope.open = false;
    scope.entries = new WeakMap();
  }
}

/**
 * JSON, not delimiters — a seed permission is caller-supplied text and must not
 * be able to alias another key by containing a separator. The spelling is the
 * grants cache's (`grantsCacheKey`): `null` and `undefined` collapse, which is
 * behaviour-preserving because the resolver only ever tests the tenant and the
 * seed email for truthiness, and an absent seed list resolves exactly as `[]`.
 */
function memoKey(userId: string, opts: ResolveUserAuthzGrantsOptions): string {
  return JSON.stringify([
    userId,
    opts.tenantId ?? null,
    opts.seedEmail ?? null,
    Array.isArray(opts.seedPermissions) ? opts.seedPermissions : [],
  ]);
}

/** One resolution's interaction with the memo, opened at the top of `resolveUserAuthzGrants`. */
export interface RequestGrantsMemoAttempt {
  /** The envelope an earlier resolution in this request produced, cloned for the caller. */
  hit?: UserAuthzGrants;
  /**
   * Store a freshly resolved envelope. `resolvedAtMs` is the clock the
   * resolution's validity verdicts were taken at; `nextBoundaryMs` is
   * `nextGrantValidityBoundary` over the rows those verdicts were taken on.
   */
  commit(grants: UserAuthzGrants, resolvedAtMs: number, nextBoundaryMs: number | undefined): void;
}

/**
 * Open the memo for one resolution. Returns `undefined` — the plain fresh
 * path, no side effects beyond registering the engine's write observer — outside
 * a `resolveAuthzContext` scope or after it closed, for a `bypassGrantsCache`
 * caller, and for a `ql` that is not an object, carries no write epoch
 * (`epochNow` undefined) or cannot register a middleware.
 *
 * `epochNow` is the engine's write epoch as `resolveUserAuthzGrants` reads it
 * (`readWriteEpoch`), passed in rather than re-derived so that the one
 * structural check of that seam stays where it is.
 */
export function openRequestGrantsMemo(
  ql: unknown,
  userId: string,
  opts: ResolveUserAuthzGrantsOptions,
  epochNow: number | undefined,
): RequestGrantsMemoAttempt | undefined {
  if (opts.bypassGrantsCache) return undefined;
  const scope = scopeStorage.getStore();
  if (!scope || !scope.open) return undefined;
  if (!ql || typeof ql !== 'object' || epochNow === undefined) return undefined;
  const observed = observeEngineWrites(ql);
  if (!observed) return undefined;
  if (observed.attachedNow) scope.attachedHere.add(ql);
  const { observer } = observed;

  const key = memoKey(userId, opts);
  const now = opts.nowMs ?? Date.now();
  const watchedStarted = observer.started - observer.unwatchedStarted;
  const watchedCompleted = observer.completed - observer.unwatchedCompleted;
  const existing = scope.entries.get(ql)?.get(key);
  if (
    existing
    && existing.nonWriteBumpsAtOpen === observer.nonWriteBumps
    // [ADR-0127 D8] Every epoch bump since the open is a `sys_session` write
    // the observer saw enter; any other write, or one not yet seen, declines.
    && epochNow - existing.epochAtOpen === observer.unwatchedStarted - existing.unwatchedStartedAtOpen
    && existing.watchedStartedAtOpen === watchedStarted
    && existing.watchedCompletedAtOpen === watchedCompleted
    && watchedStarted === watchedCompleted
    && existing.resolvedAtMs <= now
    && (existing.nextBoundaryMs === undefined || now < existing.nextBoundaryMs)
  ) {
    return { hit: structuredClone(existing.value), commit: () => {} };
  }

  const watchedStartedAtOpen = watchedStarted;
  const watchedCompletedAtOpen = watchedCompleted;
  const unwatchedStartedAtOpen = observer.unwatchedStarted;
  const nonWriteBumpsAtOpen = observer.nonWriteBumps;
  return {
    commit(grants, resolvedAtMs, nextBoundaryMs) {
      if (!scope.open || scope.attachedHere.has(ql)) return;
      let perEngine = scope.entries.get(ql);
      if (!perEngine) {
        perEngine = new Map();
        scope.entries.set(ql, perEngine);
      }
      perEngine.set(key, {
        value: structuredClone(grants),
        epochAtOpen: epochNow,
        watchedStartedAtOpen,
        watchedCompletedAtOpen,
        unwatchedStartedAtOpen,
        nonWriteBumpsAtOpen,
        resolvedAtMs,
        nextBoundaryMs,
      });
    },
  };
}
