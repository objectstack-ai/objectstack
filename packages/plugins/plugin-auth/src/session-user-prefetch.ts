// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40648] Which user a session token resolved to last time, so the user row
 * can be read beside the session row instead of after it.
 *
 * ## The cost it removes
 *
 * `auth.api.getSession` reads the session of record by token, then the user
 * by `session.userId`: two serial store round trips on every authenticated
 * request, before the grant wave. On a remote store (25–70 ms a round) that
 * second round is paid again by every request of a page load. Nothing in the
 * session read can be skipped, and the user read cannot start until the
 * session read names the user — unless the token already named one.
 *
 * ## What it holds
 *
 * One entry per token this process has resolved: the SHA-256 of the token
 * (hex) → the id of the user that token's session row named. ⛔ Never the raw
 * token, never any session state (expiry, revocation, organization,
 * impersonation, the row itself) and never any user state. A session token is
 * a random credential minted for one user, and a refresh keeps it, so the
 * mapping does not change while the token lives.
 *
 * Bounded at {@link SESSION_USER_PREFETCH_MAX_ENTRIES} entries per adapter
 * instance (one per auth manager, so one per kernel), least recently used
 * first out. An entry is a 64-character key and a user id: about 200–300
 * bytes with the map's own overhead, so the bound is about 0.3 MB per kernel.
 *
 * ## Why this is not a session cache (ADR-0127 D7)
 *
 * D7 keeps the session of record uncached because a cached session answers
 * for a session that was revoked, expired, banned or signed out. This answers
 * nothing about a session:
 *
 *  - The session row is read from the store on every request, exactly as
 *    before, and every check on it (the revocation tombstone, expiry, the
 *    ban and session controls downstream) runs on that fresh row.
 *  - The user row is a fresh read too. The hint only decides WHEN it is
 *    issued: beside the session read, instead of after it.
 *  - Nothing is authorized from the hint. The prefetched row is used only when
 *    the fresh session row names the same user id; a session read that
 *    answers nothing discards it, and a different id discards it and reads
 *    the named user the ordinary way. A miss is today's serial path.
 *
 * So a revoked token with a warm hint answers exactly what it answers without
 * one: no session, after one wasted user read.
 *
 * ## What the user read can reveal
 *
 * Only the hinted id is read, and the hint for a token is only ever the user
 * that token's own session named in this process. A caller can make the
 * server read no user it could not already make it read with that token.
 */

import { createHash } from 'node:crypto';

/** Entries per adapter instance; see the module doc for the memory bound. */
export const SESSION_USER_PREFETCH_MAX_ENTRIES = 1_000;

/** The hint store for one adapter instance. */
export interface SessionUserPrefetch {
  /** The user id the token resolved to last time in this process, if any. */
  hintFor(token: string): string | undefined;
  /** Record what a fresh session read of `token` named. */
  remember(token: string, userId: string): void;
  /** Forget `token` (its session read answered nothing, or named another user). */
  forget(token: string): void;
  /** Entries held, for tests. */
  readonly size: number;
}

const keyOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/** A new, empty hint store bounded at `maxEntries`. */
export function createSessionUserPrefetch(maxEntries: number = SESSION_USER_PREFETCH_MAX_ENTRIES): SessionUserPrefetch {
  // A Map iterates in insertion order: re-inserting on a hit makes the first
  // key the least recently used one.
  const entries = new Map<string, string>();
  return {
    hintFor(token) {
      if (!token) return undefined;
      const key = keyOf(token);
      const userId = entries.get(key);
      if (userId === undefined) return undefined;
      entries.delete(key);
      entries.set(key, userId);
      return userId;
    },
    remember(token, userId) {
      if (!token || !userId) return;
      const key = keyOf(token);
      entries.delete(key);
      entries.set(key, userId);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    forget(token) {
      if (token) entries.delete(keyOf(token));
    },
    get size() {
      return entries.size;
    },
  };
}
