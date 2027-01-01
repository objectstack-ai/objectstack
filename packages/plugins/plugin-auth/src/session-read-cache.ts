// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42430] The "who is calling" read, held across requests in this process:
 * the session row by token and the user row it names, exactly as the
 * ObjectQL adapter answers better-auth's `findSession` today, kept for up to
 * the deployment's TTL and evicted by the engine's own write path.
 *
 * ## The ruling this implements
 *
 * ADR-0127 D7 kept the session read uncached until a decision re-opened
 * #4785. The maintainer made that decision on #42430 (ruling 2026-12-21,
 * amended the same day): **open a cross-request cache of the session read,
 * server-side, in process**, default TTL one hour, `0` a real uncached path.
 * Two doors stay closed: ⛔ not better-auth's `cookieCache` and ⛔ not
 * `secondaryStorage` (`host-session-cache-retired.ts`). The session of record
 * stays `sys_session`, and revocation stays ONE write to it: this cache is
 * evicted by the engine's write seam, never by each control remembering to.
 *
 * ## What it holds
 *
 * One entry per session token this process resolved: the SHA-256 of the
 * token (hex, ⛔ never the raw token as a key) → a private clone of the
 * adapter's `findSession` answer (the session row with its user row joined),
 * the session id and the user id it names, and when it was read. Bounded at
 * {@link SESSION_READ_CACHE_MAX_ENTRIES}, least recently used first out.
 *
 * ## When an entry is served — every condition, every time
 *
 *  - **Only where the read is a "who is calling" read.** A read is served or
 *    stored only inside {@link runCacheableSessionRead}: the in-process
 *    `auth.api.getSession` (the doors' identity read) and the HTTP
 *    `GET /get-session` route. Everything else better-auth does — a sensitive
 *    operation (`sensitiveSessionMiddleware` re-reads with
 *    `disableCookieCache: true`), sign-out, the session lists, revoke,
 *    password change — reads the table, because it never runs in that scope.
 *    A `getSession` that asks `disableCookieCache: true` reads the table too.
 *  - **Within the TTL** ({@link resolveSessionReadCacheTtlMs}).
 *  - **Not expired.** The cached session's own `expiresAt` is checked on
 *    every hit; better-auth checks it again, and `customSession`'s idle,
 *    absolute and IP-list judgements (ADR-0069 D4/D5) run on every request
 *    against the row and the clock, so a session never outlives its limits
 *    because of the cache.
 *  - **No write is in flight, or has landed since the read opened, on that
 *    session, that user, that token, or "all".** The engine's middleware
 *    chain is the one road a write to `sys_session` / `sys_user` takes in this
 *    process (better-auth's adapter writes with `engine.insert` / `update` /
 *    `delete`, and so does every platform control). A write ENTERING the
 *    chain evicts the entries it can change and blocks storing a read that
 *    overlapped it; when it settles it evicts again, and — inside a unit of
 *    work, where the row is final only when the unit ends — it keeps
 *    blocking until the unit commits or rolls back and then evicts a third
 *    time (a unit this engine never opened: until the TTL). A write naming one row
 *    by id evicts that row's entries; one naming a user's sessions
 *    (`where.user_id`) or a token evicts those; any other predicate evicts
 *    every entry. That covers sign-out, revoke (`revoked_at` / a past
 *    `expires_at`, ADR-0069 D4), idle and absolute timeouts, the concurrent
 *    cap, a password change (`sys_user.password_changed_at`), a ban and a
 *    deactivation.
 *  - **The heartbeat refreshes, it does not evict.** The once-a-minute
 *    `last_activity_at` write (`enforceSessionControls`) is recognised by its
 *    shape — an update of one session by id writing that column alone — and
 *    patches the cached row instead; evicting on it would miss every active
 *    session once a minute. The row that write answers is the stored one, so a
 *    session another process ended is dropped there ([#46461]).
 *
 * Served values are clones: better-auth and `customSession` decorate what
 * they are handed, and two readers must never alias one object.
 *
 * ## What it cannot see, stated exactly
 *
 * A write this process's engine never carries — another instance, the old
 * and new containers of a deploy roll, a control plane or a script writing
 * the store directly — is seen up to the TTL late. The end of a session in use
 * is seen at its next heartbeat, about a minute. A host that writes those
 * tables out of process calls {@link SessionReadCache.evict} (exposed as
 * `AuthManager#evictSessionReads`) after its write. The TTL is logged once
 * when the cache is built.
 *
 * An engine without `registerMiddleware` (a test double), or one whose
 * registration threw, has no observable write seam: nothing is cached.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

/** The default TTL: one hour (#42430, maintainer ruling 2026-12-21 「默认按照1小时吧」). */
export const SESSION_READ_CACHE_TTL_MS = 3_600_000;

/** The deployment knob, in milliseconds. Deployment config, never a settings row. `0` = off. */
export const SESSION_READ_CACHE_TTL_ENV = 'OS_AUTH_SESSION_READ_CACHE_TTL_MS';

/** Entries per cache (one cache per auth manager, so per kernel). */
export const SESSION_READ_CACHE_MAX_ENTRIES = 10_000;

/** How the engine reports the end of the unit of work a write ran in (`ObjectQL#runWhenOpenUnitSettles`). */
type UnitSettlement = 'committed' | 'rolled-back' | 'unknown';
type WhenUnitSettles = (settled: (outcome: UnitSettlement) => void, transaction?: unknown) => void;

/** Per-target write marks kept before they are folded into one "all" mark. */
const WRITE_MARKS_MAX = 10_000;

const SESSION_OBJECT = 'sys_session';
const USER_OBJECT = 'sys_user';

/** Engine operations that read; every other operation on a watched object is a write. */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** The heartbeat's column — the one write to `sys_session` that refreshes instead of evicting. */
const HEARTBEAT_COLUMN = 'last_activity_at';

/** Malformed values already warned about. */
const warnedMalformedTtl = new Set<string>();

/**
 * The TTL this deployment configured, in ms: {@link SESSION_READ_CACHE_TTL_MS}
 * when {@link SESSION_READ_CACHE_TTL_ENV} is unset or blank, `0` (off) when it
 * reads `0`.
 *
 * ⚠️ A malformed value resolves to `0` (off) and warns once — the same arm as
 * `OS_AUTH_SIGNING_KEY_CACHE_TTL_MS`: folding a typo into the one-hour default
 * would hand the operator a LONGER window than the one they were setting.
 */
export function resolveSessionReadCacheTtlMs(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): number {
  const raw = env[SESSION_READ_CACHE_TTL_ENV];
  if (raw === undefined || raw.trim() === '') return SESSION_READ_CACHE_TTL_MS;
  const parsed = Number(raw.trim());
  if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  if (!warnedMalformedTtl.has(raw)) {
    warnedMalformedTtl.add(raw);
    console.warn(
      `[AuthManager] ${SESSION_READ_CACHE_TTL_ENV}=${JSON.stringify(raw)} is not a non-negative number ` +
        `of milliseconds, so the session read cache is OFF (every request reads sys_session and sys_user). ` +
        `Set it to a number of milliseconds, 0 for off, or unset it for the one-hour default.`,
    );
  }
  return 0;
}

/** The SHA-256 (hex) of a session token: the only form a token is keyed by. */
export function sessionTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

// ── The scope: where a read may be served or stored ───────────────────────

const cacheableScope = new AsyncLocalStorage<boolean>();

/** Run `fn` as a "who is calling" read: session reads inside it may be served from, and stored in, the cache. */
export function runCacheableSessionRead<T>(fn: () => T): T {
  return cacheableScope.run(true, fn);
}

/** Run `fn` with every session read inside it going to the table, whatever scope it was called from. */
export function runFreshSessionRead<T>(fn: () => T): T {
  return cacheableScope.run(false, fn);
}

/** Is the code running now inside {@link runCacheableSessionRead}? */
export function inCacheableSessionRead(): boolean {
  return cacheableScope.getStore() === true;
}

/**
 * Does this `getSession` input ask for a fresh read? better-auth's own
 * spelling for "do not answer from a cache" is `query.disableCookieCache`.
 */
export function asksFreshSessionRead(input: unknown): boolean {
  const query = (input as { query?: { disableCookieCache?: unknown } } | undefined)?.query;
  const flag = query?.disableCookieCache;
  return flag === true || flag === 'true';
}

// ── The cache ─────────────────────────────────────────────────────────────

/** What a write can change, as the write names it. */
export type SessionReadTarget =
  | { readonly kind: 'all' }
  | { readonly kind: 'session'; readonly id: string }
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'token'; readonly hash: string };

/** The host's out-of-process eviction: by token, token hash, user id, or everything. */
export interface SessionReadEviction {
  readonly token?: string;
  readonly tokenHash?: string;
  readonly userId?: string;
  readonly sessionId?: string;
  readonly all?: boolean;
}

interface Entry {
  readonly hash: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly readAtMs: number;
  value: Record<string, unknown>;
}

/** A read in progress: the write sequence when it opened. */
export interface SessionReadOpening {
  readonly hash: string;
  readonly openedAt: number;
  readonly readAtMs: number;
}

type Middleware = (ctx: { object?: unknown; operation?: unknown; data?: any; options?: any; context?: any; result?: any }, next: () => Promise<void>) => Promise<void>;

function scalarId(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function rowField(row: Record<string, unknown> | null | undefined, snake: string, camel: string): unknown {
  if (!row) return undefined;
  return row[snake] !== undefined ? row[snake] : row[camel];
}

function timeOf(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const at = value instanceof Date ? value.getTime() : new Date(value as string | number).getTime();
  return Number.isFinite(at) ? at : undefined;
}

/**
 * The session row's columns `enforceSessionControls` reads, from a cached
 * entry, in the engine's spelling. `undefined` when the row does not carry
 * the heartbeat column in either spelling — the caller then reads the table.
 */
export interface CachedSessionControlsRow {
  id: string;
  user_id: unknown;
  created_at: unknown;
  last_activity_at: unknown;
  revoked_at: unknown;
}

export interface SessionReadCacheOptions {
  /** The engine the adapter reads and writes through — the eviction seam. */
  readonly engine: unknown;
  /** TTL in ms. Omitted: {@link resolveSessionReadCacheTtlMs}. `0` builds no cache. */
  readonly ttlMs?: number;
  readonly maxEntries?: number;
  /** Clock, for tests. */
  readonly now?: () => number;
}

/**
 * The cache for one auth manager. Built by {@link createSessionReadCache},
 * which answers `undefined` when the TTL is `0` or the engine offers no write
 * seam — the uncached path, byte for byte.
 */
export class SessionReadCache {
  readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, Entry>();
  /** Bumped on every write's start and settle. */
  private seq = 0;
  /** A read opened at or before this mark never stores. */
  private allMark = 0;
  private readonly sessionMarks = new Map<string, number>();
  private readonly userMarks = new Map<string, number>();
  private readonly tokenMarks = new Map<string, number>();
  private readonly inflight = new Map<number, SessionReadTarget>();
  /**
   * Writes that settled inside a unit of work that has not ended: their
   * targets stay unserved and unstored until the unit commits or rolls back.
   * `until` is set only for a unit the engine cannot report on.
   */
  private readonly pendingSettle = new Map<number, { target: SessionReadTarget; until?: number }>();
  private nextWrite = 0;
  private readonly whenUnitSettles: WhenUnitSettles | undefined;

  constructor(options: { ttlMs: number; maxEntries?: number; now?: () => number; whenUnitSettles?: WhenUnitSettles }) {
    this.ttlMs = options.ttlMs;
    this.maxEntries = options.maxEntries ?? SESSION_READ_CACHE_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
    this.whenUnitSettles = options.whenUnitSettles;
  }

  /** Entries held, for tests. */
  get size(): number {
    return this.entries.size;
  }

  /** A clone of the entry for `token`, when every serving condition holds; else `undefined`. */
  serve(token: string): Record<string, unknown> | undefined {
    const hash = sessionTokenHash(token);
    const entry = this.entries.get(hash);
    if (!entry) return undefined;
    const now = this.now();
    if (now - entry.readAtMs >= this.ttlMs || this.expired(entry, now) || this.blockedByInflight(entry)) {
      this.entries.delete(hash);
      return undefined;
    }
    let copy: Record<string, unknown>;
    try {
      copy = structuredClone(entry.value);
    } catch {
      this.entries.delete(hash);
      return undefined;
    }
    this.entries.delete(hash);
    this.entries.set(hash, entry);
    return copy;
  }

  /** Mark the start of a table read for `token`; pass the answer to {@link store}. */
  open(token: string): SessionReadOpening {
    this.releaseLapsed();
    return { hash: sessionTokenHash(token), openedAt: this.seq, readAtMs: this.now() };
  }

  /**
   * Keep what a table read answered, unless a write on its session, its user,
   * its token or "all" started since it opened or is in flight.
   */
  store(opening: SessionReadOpening, value: Record<string, unknown>, sessionId: string, userId: string): void {
    if (!sessionId || !userId) return;
    // A hold released since the read opened marks its target, so that read is refused below.
    this.releaseLapsed();
    const entry: Entry = { hash: opening.hash, sessionId, userId, readAtMs: opening.readAtMs, value };
    if (this.allMark > opening.openedAt) return;
    if ((this.sessionMarks.get(sessionId) ?? 0) > opening.openedAt) return;
    if ((this.userMarks.get(userId) ?? 0) > opening.openedAt) return;
    if ((this.tokenMarks.get(opening.hash) ?? 0) > opening.openedAt) return;
    if (this.blockedByInflight(entry) || this.expired(entry, this.now())) return;
    try {
      entry.value = structuredClone(value);
    } catch {
      return;
    }
    this.entries.delete(opening.hash);
    this.entries.set(opening.hash, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** Drop the entry for `token` without marking a write (its read answered nothing). */
  forget(token: string): void {
    this.entries.delete(sessionTokenHash(token));
  }

  /**
   * The cached row of session `sessionId` as `enforceSessionControls` reads
   * it, when the entry is still served; `undefined` otherwise.
   */
  sessionControlsRow(sessionId: string | undefined): CachedSessionControlsRow | undefined {
    if (!sessionId) return undefined;
    const now = this.now();
    for (const entry of this.entries.values()) {
      if (entry.sessionId !== sessionId) continue;
      if (now - entry.readAtMs >= this.ttlMs || this.expired(entry, now) || this.blockedByInflight(entry)) return undefined;
      const row = entry.value;
      const hasHeartbeat = Object.prototype.hasOwnProperty.call(row, HEARTBEAT_COLUMN)
        || Object.prototype.hasOwnProperty.call(row, 'lastActivityAt');
      if (!hasHeartbeat) return undefined;
      return {
        id: sessionId,
        user_id: rowField(row, 'user_id', 'userId'),
        created_at: rowField(row, 'created_at', 'createdAt'),
        last_activity_at: rowField(row, HEARTBEAT_COLUMN, 'lastActivityAt'),
        revoked_at: rowField(row, 'revoked_at', 'revokedAt'),
      };
    }
    return undefined;
  }

  /** The host's eviction for a write this process's engine did not carry. */
  evict(what: SessionReadEviction = { all: true }): void {
    const targets: SessionReadTarget[] = [];
    if (what.all) targets.push({ kind: 'all' });
    if (what.token) targets.push({ kind: 'token', hash: sessionTokenHash(what.token) });
    if (what.tokenHash) targets.push({ kind: 'token', hash: what.tokenHash });
    if (what.userId) targets.push({ kind: 'user', id: what.userId });
    if (what.sessionId) targets.push({ kind: 'session', id: what.sessionId });
    if (targets.length === 0) targets.push({ kind: 'all' });
    for (const target of targets) {
      this.mark(target);
      this.drop(target);
    }
  }

  /** The engine middleware for `object` (`sys_session` or `sys_user`). */
  middlewareFor(object: string): Middleware {
    return async (ctx, next) => {
      const operation = ctx?.operation;
      if (typeof operation === 'string' && READ_OPERATIONS.has(operation)) return next();
      // A new row changes no entry: no cached read answers for a row that did
      // not exist. Inside a unit of work, though, a read on the unit's own
      // handle can see the new row before it is final, so the row is held
      // until that unit ends, like any other write (nothing is held when no
      // unit is open).
      if (operation === 'insert') {
        // While the insert runs (its after-phase included) no read of the new
        // row is stored; once it returns or throws, the row is held until its
        // unit ends.
        const write = ++this.nextWrite;
        this.inflight.set(write, insertedTargetOf(object, ctx));
        try {
          await next();
        } finally {
          this.holdUntilSettled(write, insertedTargetOf(object, ctx), ctx?.context?.transaction, true);
          this.inflight.delete(write);
        }
        return;
      }
      const heartbeat = object === SESSION_OBJECT ? heartbeatOf(ctx) : undefined;
      if (heartbeat) {
        try {
          await next();
        } catch (error) {
          // [#46461] The engine's word for a row that is gone. Any other
          // failure says nothing about the session, and the entry stays.
          if ((error as { code?: unknown } | undefined)?.code === 'RECORD_NOT_FOUND') {
            this.mark({ kind: 'session', id: heartbeat.sessionId });
            this.drop({ kind: 'session', id: heartbeat.sessionId });
          }
          throw error;
        }
        // Landed: entries of that session carry the new instant, and a read
        // that overlapped the write is not stored with the old one.
        this.mark({ kind: 'session', id: heartbeat.sessionId });
        // [#46461] The write answers the row as it is stored: one that another
        // process ended is not held any longer.
        if (this.endedElsewhere(heartbeat.sessionId, ctx.result)) this.drop({ kind: 'session', id: heartbeat.sessionId });
        else this.refresh(heartbeat.sessionId, heartbeat.value);
        return;
      }
      const target = targetOf(object, ctx);
      const write = ++this.nextWrite;
      this.inflight.set(write, target);
      this.mark(target);
      this.drop(target);
      try {
        await next();
      } finally {
        // Inside a unit of work the row is final only when the unit ENDS:
        // until it commits, another connection still reads the old row, and
        // a read on the unit's own handle reads a row that may never commit.
        // So the target stays unserved and unstored past this point until
        // the unit commits or rolls back, and is evicted and marked again
        // then (`ObjectQL#runWhenOpenUnitSettles`; with no unit open it
        // reports at once).
        this.holdUntilSettled(write, target, ctx?.context?.transaction);
        this.inflight.delete(write);
        this.mark(target);
        this.drop(target);
      }
    };
  }

  /**
   * Hold `target` until the unit of work the write ran in ends. `onlyInUnit`
   * (an insert): with no unit open the write is final at once, and nothing
   * is held, marked or dropped.
   */
  private holdUntilSettled(write: number, target: SessionReadTarget, transaction: unknown, onlyInUnit = false): void {
    if (!this.whenUnitSettles) return;
    if (!onlyInUnit) this.pendingSettle.set(write, { target });
    let inCall = true;
    let ran = false;
    const settled = (outcome: UnitSettlement) => {
      if (ran) return;
      ran = true;
      if (onlyInUnit && inCall && outcome === 'committed') return;
      if (outcome === 'unknown') {
        // A unit this engine never opened: it is never reported, so the hold
        // lasts as long as an entry could (the TTL), then releases.
        this.pendingSettle.set(write, { target, until: this.now() + this.ttlMs });
        if (onlyInUnit) {
          this.mark(target);
          this.drop(target);
        }
        return;
      }
      this.release(write, target);
    };
    try {
      this.whenUnitSettles(settled, transaction);
    } catch {
      settled('unknown');
    }
    inCall = false;
    if (onlyInUnit && !ran) {
      this.pendingSettle.set(write, { target });
      this.mark(target);
      this.drop(target);
    }
  }

  private release(write: number, target: SessionReadTarget): void {
    this.pendingSettle.delete(write);
    this.mark(target);
    this.drop(target);
  }

  private refresh(sessionId: string, value: unknown): void {
    for (const entry of this.entries.values()) {
      if (entry.sessionId !== sessionId) continue;
      const row = entry.value;
      if (Object.prototype.hasOwnProperty.call(row, HEARTBEAT_COLUMN)) row[HEARTBEAT_COLUMN] = value;
      if (Object.prototype.hasOwnProperty.call(row, 'lastActivityAt')) row.lastActivityAt = value;
    }
  }

  private mark(target: SessionReadTarget): void {
    this.seq += 1;
    const at = this.seq;
    switch (target.kind) {
      case 'all':
        this.allMark = at;
        break;
      case 'session':
        this.sessionMarks.set(target.id, at);
        break;
      case 'user':
        this.userMarks.set(target.id, at);
        break;
      case 'token':
        this.tokenMarks.set(target.hash, at);
        break;
    }
    if (this.sessionMarks.size + this.userMarks.size + this.tokenMarks.size > WRITE_MARKS_MAX) {
      // Bounded memory: fold every per-target mark into one "all" mark. Reads
      // that opened before now will not store; nothing is served wrongly.
      this.sessionMarks.clear();
      this.userMarks.clear();
      this.tokenMarks.clear();
      this.allMark = at;
    }
  }

  private drop(target: SessionReadTarget): void {
    if (target.kind === 'all') {
      this.entries.clear();
      return;
    }
    for (const [hash, entry] of this.entries) {
      if (matches(target, entry)) this.entries.delete(hash);
    }
  }

  private blockedByInflight(entry: Entry): boolean {
    for (const target of this.inflight.values()) if (matches(target, entry)) return true;
    this.releaseLapsed();
    for (const pending of this.pendingSettle.values()) if (matches(pending.target, entry)) return true;
    return false;
  }

  /** Release the holds of units the engine cannot report on once they reach the TTL. */
  private releaseLapsed(): void {
    if (this.pendingSettle.size === 0) return;
    const now = this.now();
    for (const [write, pending] of this.pendingSettle) {
      if (pending.until !== undefined && now >= pending.until) this.release(write, pending.target);
    }
  }

  /**
   * Does the row a heartbeat answered say that the session it was written for
   * no longer holds: revoked, expired, or another user's? An answer that is not
   * a row says nothing, and the entry stays.
   */
  private endedElsewhere(sessionId: string, answered: unknown): boolean {
    if (typeof answered !== 'object' || answered === null || Array.isArray(answered)) return false;
    const row = answered as Record<string, unknown>;
    if (rowField(row, 'revoked_at', 'revokedAt')) return true;
    const expiresAt = timeOf(rowField(row, 'expires_at', 'expiresAt'));
    if (expiresAt !== undefined && expiresAt <= this.now()) return true;
    const userId = scalarId(rowField(row, 'user_id', 'userId'));
    if (userId === undefined) return false;
    for (const entry of this.entries.values()) {
      if (entry.sessionId === sessionId && entry.userId !== userId) return true;
    }
    return false;
  }

  private expired(entry: Entry, now: number): boolean {
    const at = timeOf(rowField(entry.value, 'expires_at', 'expiresAt'));
    return at !== undefined && at <= now;
  }
}

function matches(target: SessionReadTarget, entry: Entry): boolean {
  switch (target.kind) {
    case 'all':
      return true;
    case 'session':
      return entry.sessionId === target.id;
    case 'user':
      return entry.userId === target.id;
    case 'token':
      return entry.hash === target.hash;
  }
}

/** The row a write names by id: `data.id` (update by id) or a scalar `where.id`. */
function writtenId(ctx: { data?: any; options?: any }): string | undefined {
  return scalarId(ctx?.data?.id) ?? scalarId(ctx?.options?.where?.id) ?? scalarId(ctx?.options?.id);
}

/** The row an insert into `object` created, as narrowly as the insert names it. */
function insertedTargetOf(object: string, ctx: { data?: any; options?: any; result?: any }): SessionReadTarget {
  const data = ctx?.data;
  if (Array.isArray(data)) return { kind: 'all' };
  const id = scalarId(ctx?.result?.id) ?? scalarId(data?.id);
  if (object === USER_OBJECT) return id ? { kind: 'user', id } : { kind: 'all' };
  if (id) return { kind: 'session', id };
  const token = scalarId(data?.token);
  return token ? { kind: 'token', hash: sessionTokenHash(token) } : { kind: 'all' };
}

/** What a write to `object` can change, as narrowly as the write itself names it. */
function targetOf(object: string, ctx: { data?: any; options?: any }): SessionReadTarget {
  const id = writtenId(ctx);
  if (object === USER_OBJECT) return id ? { kind: 'user', id } : { kind: 'all' };
  if (id) return { kind: 'session', id };
  const where = ctx?.options?.where;
  const userId = scalarId(where?.user_id) ?? scalarId(where?.userId);
  if (userId && where && Object.keys(where).length === 1) return { kind: 'user', id: userId };
  const token = scalarId(where?.token);
  if (token && where && Object.keys(where).length === 1) return { kind: 'token', hash: sessionTokenHash(token) };
  return { kind: 'all' };
}

/** The heartbeat's shape: an update of ONE session by id that writes `last_activity_at` and nothing else. */
function heartbeatOf(ctx: { operation?: unknown; data?: any; options?: any }): { sessionId: string; value: unknown } | undefined {
  if (ctx?.operation !== 'update') return undefined;
  const data = ctx.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const sessionId = writtenId(ctx);
  if (!sessionId) return undefined;
  if (ctx.options?.multi) return undefined;
  const keys = Object.keys(data).filter((k) => k !== 'id');
  if (keys.length !== 1 || keys[0] !== HEARTBEAT_COLUMN) return undefined;
  return { sessionId, value: data[HEARTBEAT_COLUMN] };
}

/**
 * Build the cache for one auth manager, or `undefined` for the uncached path:
 * the TTL is `0`, or the engine has no observable write seam. The observers
 * are registered HERE, before the first read, so no write is missed.
 */
export function createSessionReadCache(options: SessionReadCacheOptions): SessionReadCache | undefined {
  const ttlMs = options.ttlMs ?? resolveSessionReadCacheTtlMs();
  if (!(ttlMs > 0)) return undefined;
  const engine = options.engine;
  if (!engine || typeof engine !== 'object') return undefined;
  const register = (engine as { registerMiddleware?: unknown }).registerMiddleware;
  if (typeof register !== 'function') return undefined;
  // [#42430] The engine's unit-settle seam, so a write inside a unit of work
  // holds its target until the unit commits or rolls back. An engine without
  // it (a test double) holds nothing past the write's own settle.
  const seam = (engine as { runWhenOpenUnitSettles?: unknown }).runWhenOpenUnitSettles;
  const whenUnitSettles: WhenUnitSettles | undefined = typeof seam === 'function'
    ? (settled, transaction) => (seam as WhenUnitSettles).call(engine, settled, transaction)
    : undefined;
  const cache = new SessionReadCache({ ttlMs, maxEntries: options.maxEntries, now: options.now, whenUnitSettles });
  try {
    // [#47749] ⛔ For every object, never with `{ object }`: a registration
    // keyed to an object declares a gate on it (`hasObjectMiddleware`), and the
    // analytics native-SQL path gives such an object up. This one watches
    // writes and gates no read, so it finds its two objects itself.
    const watched = new Map([SESSION_OBJECT, USER_OBJECT].map((object) => [object, cache.middlewareFor(object)]));
    (register as (fn: Middleware) => void).call(engine, (ctx, next) => {
      const watch = watched.get(String(ctx?.object));
      return watch ? watch(ctx, next) : next();
    });
  } catch {
    return undefined;
  }
  return cache;
}
