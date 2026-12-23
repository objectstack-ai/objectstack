// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The signing-key read, held across requests under BOTH halves of the
 * cross-request caching rule (#24061).
 *
 * ## What is read, and how often
 *
 * better-auth's `jwt` plugin reads the `sys_jwks` keyring every time it signs:
 * the `set-auth-jwt` header of an HTTP `/get-session`, `/token`, and the OIDC /
 * MCP provider's tokens. Each read is two serial round trips on a real engine —
 * the key rows, then the `private_key` readback (`internal-field-readback.ts`)
 * — for a table that changes when a key is minted or rotated, which is almost
 * never. In-process session reads stopped signing altogether
 * (`protectGetSessionJwtHook`), so this is the read that is left.
 *
 * ## The rule this cache is held to
 *
 * The accepted cross-request caching design for the authenticated request path
 * (#11633, ruled) admits no cached answer on this path unless (a) every write
 * that can change it passes a seam this process observes, and (b) a TTL bounds
 * the case where (a) fails. Both. So:
 *
 *  - **(a) The write seam.** The engine's middleware chain is the one road a
 *    write to `sys_jwks` takes in this process: better-auth mints and rotates
 *    keys through its storage adapter, which writes with `engine.insert` /
 *    `update` / `delete` (`objectql-adapter.ts`), and the data API writes
 *    through the same engine. A middleware registered on `sys_jwks` counts
 *    every write that ENTERS it and, in a `finally` around `next()`, every
 *    write whose driver step has SETTLED. An entry is served only while both
 *    counters read what they read when the entry's read OPENED and no write is
 *    in flight — so a write retires the entry the moment it starts, and a read
 *    that overlapped a write is never stored.
 *  - **(b) The bound.** The deployment knob `OS_AUTH_SIGNING_KEY_CACHE_TTL_MS`
 *    ({@link resolveSigningKeyCacheTtlMs}), default
 *    {@link SIGNING_KEY_CACHE_TTL_MS} (one hour): a write this process cannot
 *    see — another node minting its own key, a key row edited or deleted at the
 *    driver, a restore — is read at most that long after it lands. It was a
 *    fixed 30 s constant, deliberately not a configuration key; the maintainer
 *    ruled it a one-hour, configurable bound (project thread,
 *    2026-12-08T00:45:52Z, verbatim 「1小时」), the mainstream key-set cache
 *    practice (`jose`'s remote key set holds 10 min, the large identity
 *    providers hours). Keyring rows are immutable once minted, and no vendor
 *    relies on a short key cache for emergency revocation: removing a key at
 *    once is deleting its row(s) and then restarting every runtime process,
 *    whose reader starts empty (the runbook in
 *    `content/docs/deployment/environment-variables.mdx`). Both halves of the
 *    rule stand; only the bound's value moved. `0` is off, a real path: no
 *    observer is registered and every read goes to the table, exactly as an
 *    engine without the seam (ADR-0127 D6's knob shape).
 *
 * ## A rotation is not something the bound may hide
 *
 * A key past its `expires_at` signs nothing: the next signature, on whichever
 * replica makes it, mints the successor and is signed with it at once (#40269).
 * No other replica observes that write, so under (a) and (b) alone it would
 * publish a `/jwks` without the new key for up to the whole bound, and a
 * relying party reading that document would refuse good tokens. But every
 * replica holds the moment it happens, in the rows themselves. So:
 *
 *  - a held keyring is served only until its LAST live key expires; and
 *  - a keyring in rotation is held for {@link ROTATION_RECHECK_MS} at most, not
 *    for the bound. That is a keyring with no live key, whose successor may be
 *    minted anywhere at any later moment (an idle system mints it at its next
 *    signature, however late that is), and one carrying an expired key beside
 *    one minted less than {@link ROTATION_SETTLE_MS} ago, because replicas
 *    that crossed the boundary together each mint a key and a keyring held
 *    between two of those writes would miss the second.
 *
 * So another replica's new key is published here within a second of its mint,
 * and a stream of `/jwks` requests to an idle system costs one read a second,
 * not one each.
 *
 * The published document is held by others too: a relying party reads `/jwks`
 * through HTTP caches, and re-fetching on an unknown key id does not help when
 * the re-fetch meets the same cache. The `Cache-Control` of that answer follows
 * the same rule ({@link jwksCacheControl}, #42875), so no cache may serve a
 * document from before a rotation once the new key signs.
 *
 * An engine without `registerMiddleware` (a test double), or one whose
 * registration threw, has no observable write seam, so half (a) cannot hold
 * and NOTHING is cached: every read goes to the table, as before.
 *
 * ## The signer re-reads on its own failure
 *
 * A held keyring the signer cannot use — the documented fix for an
 * `OS_AUTH_SECRET` change is deleting the `sys_jwks` rows, at the driver, where
 * half (a) cannot see it — would otherwise fail every signature for the whole
 * bound. So a JWT signing failure retires the held keyring
 * ({@link createSigningFailureKeyringRetirer}), at most once per
 * {@link UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS}: the fix takes effect on the next
 * signing after the first failure, and a failure that persists costs at most one
 * keyring read per floor interval.
 *
 * ## The MCP access-token verifier reads through it too (#24186)
 *
 * `AuthManager.verifyMcpAccessToken` verifies against better-auth's `getJwks`
 * endpoint — whose keyring read IS this reader — on every call, and holds no
 * key set of its own. One held keyring, one write seam and one bound therefore
 * serve the signer, `/jwks` and the verifier alike, and a write this process
 * observes reaches all three in the same operation. The verifier receives the
 * endpoint's public projection, never a keyring row. A token signed by a key
 * the held keyring does not carry earns ONE forced re-read
 * ({@link retireHeldKeyrings}), shared while it is in flight and never sooner
 * than {@link UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS} after the previous one.
 *
 * ## What it is not
 *
 * ⛔ Not a session, grant or other authorization cache. It holds the keyring
 * rows the signer reads — the rows `/jwks` publishes and the encrypted private
 * key better-auth decrypts per signature — and nothing derived from a caller.
 * It is one entry per reader (one reader per better-auth instance), so a
 * rebuilt instance starts empty.
 */

import type { StoredJwk } from './jwt-key-algorithm.js';

/**
 * The default bound on how long a keyring read is served without a write this
 * process observed — the (b) half above: one hour (ruled 2026-12-08, see the
 * module header). The deployment overrides it with
 * {@link SIGNING_KEY_CACHE_TTL_ENV}.
 */
export const SIGNING_KEY_CACHE_TTL_MS = 3_600_000;

/** The deployment knob for the (b) bound, in milliseconds. Deployment config, never a settings row. */
export const SIGNING_KEY_CACHE_TTL_ENV = 'OS_AUTH_SIGNING_KEY_CACHE_TTL_MS';

/** Malformed values already warned about, so a rebuilt plugin list does not repeat the line. */
const warnedMalformedTtl = new Set<string>();

/**
 * The (b) bound this deployment configured, in ms: {@link SIGNING_KEY_CACHE_TTL_MS}
 * when {@link SIGNING_KEY_CACHE_TTL_ENV} is unset or blank, `0` (off) when it
 * reads `0`.
 *
 * ⚠️ A malformed value — not a finite, non-negative number — resolves to `0`
 * (off) and warns once. The same arm as `OS_LOCALIZATION_CACHE_TTL_MS`, for the
 * same reason: the default is on, so folding a typo into the default would hand
 * the operator a LONGER window than the one they were setting, while off costs
 * only the optimisation.
 */
export function resolveSigningKeyCacheTtlMs(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): number {
  const raw = env[SIGNING_KEY_CACHE_TTL_ENV];
  if (raw === undefined || raw.trim() === '') return SIGNING_KEY_CACHE_TTL_MS;
  const parsed = Number(raw.trim());
  if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  if (!warnedMalformedTtl.has(raw)) {
    warnedMalformedTtl.add(raw);
    console.warn(
      `[AuthManager] ${SIGNING_KEY_CACHE_TTL_ENV}=${JSON.stringify(raw)} is not a non-negative number ` +
        `of milliseconds, so the signing-key cache is OFF (every JWT signing reads sys_jwks). ` +
        `Set it to a number of milliseconds, 0 for off, or unset it for the one-hour default.`,
    );
  }
  return 0;
}

/**
 * How soon after one forced keyring re-read the next may be forced: by the MCP
 * access-token verifier on a token naming a key the keyring does not carry
 * (#24186), and by the signer on its own failure
 * ({@link createSigningFailureKeyringRetirer}). It bounds what a stream of such
 * tokens, or a signer that keeps failing, can cost: at most one keyring read
 * per interval, however many arrive and however they are spread.
 *
 * Thirty seconds, and decoupled from the (b) bound on purpose: tied to a
 * one-hour bound, a key minted where this process cannot see it would be
 * refused for up to an hour. Thirty seconds is `jose`'s default
 * `cooldownDuration` for the same mechanism in its remote key set: a re-fetch
 * on an unmatched key, at most once per cooldown. A fixed constant,
 * deliberately not a configuration key.
 */
export const UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS = 30_000;

/** How long after a rotation's newest key was minted the keyring still counts as in rotation. */
export const ROTATION_SETTLE_MS = 60_000;

/** How long a keyring in rotation is held: long enough to bound the reads, short enough not to hide a new key. */
export const ROTATION_RECHECK_MS = 1_000;

/**
 * The moment (epoch ms) from which `rows`, read at `readAtMs`, may no longer be
 * served from memory by the keys' own expiry: when the last live key expires,
 * `Infinity` when a key has none, and {@link ROTATION_RECHECK_MS} after the read
 * while a rotation is under way. See "A rotation is not something the bound may
 * hide" in the module header.
 */
function keyringHeldUntilMs(rows: readonly StoredJwk[], readAtMs: number): number {
  if (rows.length === 0) return Infinity;
  const expiries = rows.map((row) => (row.expiresAt == null ? Infinity : new Date(row.expiresAt).getTime()));
  const lastExpiryMs = Math.max(...expiries);
  const newestMintedAtMs = Math.max(...rows.map((row) => (row.createdAt == null ? -Infinity : new Date(row.createdAt).getTime())));
  const settling = expiries.some((at) => at <= readAtMs) && readAtMs - newestMintedAtMs < ROTATION_SETTLE_MS;
  return lastExpiryMs <= readAtMs || settling ? readAtMs + ROTATION_RECHECK_MS : lastExpiryMs;
}

/** How long an HTTP cache may serve `/jwks` when no key is about to stop signing. */
export const JWKS_MAX_AGE_SECONDS = 300;

/**
 * The `Cache-Control` of a `/jwks` answer built from `rows` at `nowMs`: fresh for
 * {@link JWKS_MAX_AGE_SECONDS}, but never past the moment the last live key stops
 * signing, and not at all while a rotation is under way or no key exists yet.
 *
 * `must-revalidate`, and ⛔ no `stale-while-revalidate`: a stale copy may lack
 * the key that signs now. The lifetime is shortened rather than dropped because
 * every request it saves counts against the per-address rate limit of the auth
 * endpoints. A key minted off schedule (its predecessor's row was deleted) has
 * no moment to end the lifetime at, so there the full lifetime is the bound.
 */
export function jwksCacheControl(rows: readonly StoredJwk[], nowMs: number): string {
  const heldForMs = rows.length === 0 ? 0 : keyringHeldUntilMs(rows, nowMs) - nowMs;
  const maxAge = heldForMs <= ROTATION_RECHECK_MS ? 0 : Math.min(JWKS_MAX_AGE_SECONDS, Math.floor(heldForMs / 1000));
  return `public, max-age=${maxAge}, must-revalidate`;
}

/**
 * `read`, also setting {@link jwksCacheControl} on the answer when the read is
 * the `/jwks` endpoint's own: the header is computed from the very rows the
 * document is built from. The endpoint reads twice when it finds no key and
 * mints the first; the last read's header stands.
 */
export function withJwksCacheControl(
  read: (ctx: any) => Promise<StoredJwk[]>,
): (ctx: any) => Promise<StoredJwk[]> {
  return async (ctx: any): Promise<StoredJwk[]> => {
    const rows = await read(ctx);
    if (ctx?.path === '/jwks') ctx.setHeader?.('cache-control', jwksCacheControl(rows, Date.now()));
    return rows;
  };
}

/** The keyring object, as the jwt plugin's schema maps it (`buildJwtPluginSchema`). */
const KEYRING_OBJECT = 'sys_jwks';

/** Engine operations that read; every other operation on the keyring is counted as a write. */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

interface KeyringWriteObserver {
  started: number;
  completed: number;
}

/**
 * One observer per engine. `null` records an engine whose registration threw:
 * it is never cached behind.
 */
const keyringWriteObservers = new WeakMap<object, KeyringWriteObserver | null>();

type Middleware = (ctx: { operation?: unknown }, next: () => Promise<void>) => Promise<void>;

/** The observer for `engine`, registered on first sight; `undefined` when the engine offers no seam. */
function observeKeyringWrites(engine: unknown): KeyringWriteObserver | undefined {
  if (!engine || typeof engine !== 'object') return undefined;
  const existing = keyringWriteObservers.get(engine);
  if (existing !== undefined) return existing ?? undefined;
  const register = (engine as { registerMiddleware?: unknown }).registerMiddleware;
  if (typeof register !== 'function') return undefined;
  const observer: KeyringWriteObserver = { started: 0, completed: 0 };
  const middleware: Middleware = async (ctx, next) => {
    const operation = ctx?.operation;
    if (typeof operation === 'string' && READ_OPERATIONS.has(operation)) return next();
    observer.started += 1;
    try {
      await next();
    } finally {
      observer.completed += 1;
    }
  };
  try {
    (register as (fn: Middleware, options: { object: string }) => void).call(engine, middleware, {
      object: KEYRING_OBJECT,
    });
  } catch {
    keyringWriteObservers.set(engine, null);
    return undefined;
  }
  keyringWriteObservers.set(engine, observer);
  return observer;
}

/**
 * Retire every keyring held for `engine`, so the next read of it goes to the
 * table: the forced re-read (#24186) that a token signed by a key the held
 * keyring does not carry earns.
 *
 * It is recorded as a keyring write that entered and settled, so the (a) rule
 * needs no second case: every held entry stops matching the counters, and a
 * read already in flight is answered but not held, exactly as when a real
 * write overlaps it. An engine with no observer holds nothing, so there is
 * nothing to retire.
 */
export function retireHeldKeyrings(engine: unknown): void {
  if (!engine || typeof engine !== 'object') return;
  const observer = keyringWriteObservers.get(engine);
  if (!observer) return;
  observer.started += 1;
  observer.completed += 1;
}

/**
 * The signer's self-heal: a function to call on every JWT signing failure. The
 * first call retires the keyring held for `engine` ({@link retireHeldKeyrings}),
 * so the next signing reads the table; a later call retires it again only once
 * {@link UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS} has passed since the last
 * retirement. Answers whether this call retired.
 */
export function createSigningFailureKeyringRetirer(options: {
  readonly engine: unknown;
  /** Clock, for tests. */
  readonly now?: () => number;
}): () => boolean {
  const now = options.now ?? (() => Date.now());
  let lastRetiredAtMs: number | undefined;
  return () => {
    const at = now();
    if (lastRetiredAtMs !== undefined && at - lastRetiredAtMs < UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS) return false;
    lastRetiredAtMs = at;
    retireHeldKeyrings(options.engine);
    return true;
  };
}

/** better-auth's stock keyring read — the read its jwks adapter makes with no `getJwks` override. */
async function readKeyring(ctx: any): Promise<StoredJwk[]> {
  return (await ctx?.context?.adapter?.findMany({ model: 'jwks' })) ?? [];
}

export interface SigningKeyReaderOptions {
  /** The engine better-auth's storage adapter writes through — the (a) seam. */
  readonly engine: unknown;
  /**
   * The read a miss performs. Omitted: better-auth's stock keyring read. A host
   * without Ed25519 passes `createHostUsableJwksReader()`, so the rows it hides
   * are hidden from the cached answer too.
   */
  readonly read?: (ctx: any) => Promise<StoredJwk[]>;
  /** Clock, for tests. */
  readonly now?: () => number;
  /**
   * The (b) bound, in ms. Omitted: {@link resolveSigningKeyCacheTtlMs}, read
   * once, when the reader is built. `0` is off: no observer, no held keyring.
   */
  readonly ttlMs?: number;
}

interface CachedKeyring {
  readonly rows: StoredJwk[];
  readonly readAtMs: number;
  /** {@link keyringHeldUntilMs} of these rows. */
  readonly heldUntilMs: number;
  readonly startedAtOpen: number;
  readonly completedAtOpen: number;
}

/**
 * The `jwt({ adapter: { getJwks } })` reader: better-auth routes all four of
 * its keyring reads through it (`getAllKeys`, `getLatestKey`,
 * `getLatestKeyByAlg`, `getKeyById`), so every signer and `/jwks` share it.
 *
 * The observer is registered HERE, when the reader is built — before the
 * first request — so a key write that precedes the first read is counted.
 */
export function createSigningKeyReader(
  options: SigningKeyReaderOptions,
): (ctx: any) => Promise<StoredJwk[]> {
  const ttlMs = options.ttlMs ?? resolveSigningKeyCacheTtlMs();
  // Off is a real path: nothing registered on the engine, nothing held.
  const observer = ttlMs > 0 ? observeKeyringWrites(options.engine) : undefined;
  const read = options.read ?? readKeyring;
  const now = options.now ?? (() => Date.now());
  let entry: CachedKeyring | undefined;

  return async (ctx: any): Promise<StoredJwk[]> => {
    if (
      observer
      && entry
      && entry.startedAtOpen === observer.started
      && entry.completedAtOpen === observer.completed
      && observer.started === observer.completed
      && now() - entry.readAtMs < ttlMs
      && now() < entry.heldUntilMs
    ) {
      return structuredClone(entry.rows);
    }

    entry = undefined;
    const startedAtOpen = observer?.started ?? 0;
    const completedAtOpen = observer?.completed ?? 0;
    const readAtMs = now();
    const rows = await read(ctx);
    if (
      observer
      && observer.started === startedAtOpen
      && observer.completed === completedAtOpen
      && observer.started === observer.completed
    ) {
      entry = { rows: structuredClone(rows), readAtMs, heldUntilMs: keyringHeldUntilMs(rows, readAtMs), startedAtOpen, completedAtOpen };
    }
    return rows;
  };
}
