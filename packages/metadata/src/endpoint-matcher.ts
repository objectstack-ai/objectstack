// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Endpoint matcher — the producer side of `IMetadataService.matchEndpoint`.
 *
 * [#5089, #5040 E2] A declared `api` metadata item owns a `method`+`path`
 * pair; this module turns the stored `api` items into a lookup the HTTP
 * dispatcher can perform once per request, between "no built-in domain
 * claimed this path" and "answer a semantic 404".
 *
 * The binding specification is the contract text on
 * `IMetadataService.matchEndpoint` and {@link ApiEndpointMatch} in
 * `packages/spec/src/contracts/metadata-service.ts` (landed by #5080/#5097).
 * This module implements it literally; where the text is silent the choice is
 * documented here rather than invented in a caller.
 *
 * ## What this module is NOT
 *
 * It is not a router. `ApiEndpointSchema.path` is a frozen vocabulary
 * (ADR-0121) that defines no template syntax — no `:param`, no `{param}` — so
 * there is nothing to compile and nothing to rank. Matching is a `Map` lookup
 * on an exact key, and {@link ApiEndpointMatch.params} is always `{}`.
 * Inventing a template syntax here would create a dialect that exists only
 * inside an implementation, which Prime Directive #12 forbids.
 *
 * ## Normalization (both sides, identically)
 *
 * - **method** — upper-cased. `ApiEndpointSchema.method` is already an
 *   upper-case `HttpMethod` enum, so this only ever changes the *query* side,
 *   which is the point: a request verb is compared case-insensitively.
 * - **path** — exactly ONE trailing slash is trimmed, and never from a lone
 *   `/`. Trimming one (not all) keeps `/x//` and `/x/` distinct, matching how
 *   every router in this stack treats an empty path segment; keeping `/`
 *   whole means the normalized form is still a legal `ApiEndpointSchema.path`
 *   and a query for `""` can never collide with a declaration of `/`.
 *   Nothing else happens to the path: **no** percent-decoding, **no** Unicode
 *   normalization, **no** case folding. 17.x compares the raw string. (Design
 *   §7-5 keeps RFC 3986 canonicalization as an explicit open question — it is
 *   a vocabulary-level decision, not an implementation detail to smuggle in.)
 *
 * ## Envelope off, body parsed (#5309)
 *
 * What arrives here is a STORED ROW, not an authored declaration: the metadata
 * layer wraps every row in its own bookkeeping — `packageId`, `state`,
 * `version`, `publishedDefinition`, … — either flat beside the body or under a
 * `metadata` key (the publish envelope). None of that is endpoint vocabulary,
 * so `peelStoredEnvelope` takes it off and `ApiEndpointSchema` sees the
 * authored body alone. Before the split, the schema's unknown-key STRIPPING
 * was load-bearing here: it silently ate the bookkeeping, which is exactly why
 * `api` could not be closed (#5271's measurement, #5384's job). Stripping is no
 * longer what makes a stored row parse.
 *
 * The body-selection half (`metadata ?? row`) is the metadata layer's existing
 * rule — `publishPackage`'s snapshot, `getPublished`, `gateApiItemsForPublish`
 * all use it — and this module now follows it too, so a publish envelope that
 * passes the publish gate is the same document this index serves. It used to
 * be the one reader that disagreed.
 *
 * ## Loud, never half-valid
 *
 * Every stored item is `ApiEndpointSchema.safeParse`-d. The answer handed back
 * is the PARSED object, so schema defaults are materialized — most importantly
 * `authRequired`, which the schema defaults to `true`: a consumer can never
 * read an author's omission as "no auth required". An item that fails to parse
 * is skipped and named at `error` level: an endpoint the author declared and
 * the runtime will not serve is a capability that silently went missing, and
 * "absence must be loud" (AGENTS.md, Route & surface ownership §3). Skipping
 * one bad item never disturbs the good ones.
 *
 * ## The publish gates, applied a second time at load (#5189, #5040 E7b)
 *
 * Parsing is necessary and NOT sufficient. `ApiEndpointSchema` accepts shapes
 * the runtime refuses and shapes ADR-0121 forbids — `type: 'proxy'`, a mapping
 * `transform`, and above all `authRequired: false` with no armed `rateLimit`.
 * E7 (#5111) hung the gates that reject those on `ObjectStackDefinitionSchema`,
 * which covers every path that parses a STACK; #5189 proved that a stored `api`
 * item need never have been part of one (`metadata.register()`, a Studio write,
 * `publishPackage`). Most gates degrade safely when bypassed — the executor
 * answers a structured 501, a mis-namespaced path simply matches nothing — but
 * D6 has no runtime counterpart at all: the runtime honours `authRequired:
 * false` faithfully and `deriveBucketConfig` returns `null` for a disarmed
 * budget, so a bypassed D6 mints an anonymous, zero-quota execution entry
 * point. That is the exact shape D6 exists to prevent.
 *
 * So every parsed item is re-judged here by
 * {@link identityFreeEndpointGateFailure} — the SAME `firstFailure` the publish
 * gate runs, minus the two gates that need an identity this module does not
 * have. The asymmetry is deliberate and worth stating: the **namespace** gate
 * needs `manifest.namespace` (a stored row carries no manifest, and deriving
 * one from the very path being judged would be circular), and the
 * **uniqueness** gate is a per-stack rule that the duplicate-claim resolution
 * below already covers store-wide. An item failing an identity-free gate is
 * EXCLUDED from the index and named at `error` level, exactly like a parse
 * failure: a bypassed endpoint that answers 404 plus a loud log is the safe
 * failure; one that answers anonymously and unmetered is not. Publish is the
 * first door; this is the backstop, never the only door.
 *
 * ## Duplicate claims
 *
 * Two stored items may claim the same METHOD+path (publish rejects that inside
 * one stack, but a direct `metadata.register()` write bypasses publish). The
 * resolution is deterministic and announced, never last-write-wins: the
 * endpoint whose `name` sorts FIRST lexicographically keeps the route, and the
 * discarded claimant is named at `error` level together with the winner and
 * the rule. Deterministic because a coin flip would make the same deployment
 * behave differently per node and per boot; loud because a declaration that
 * does not serve is exactly the "declared ≠ enforced" state this repo keeps
 * paying to remove. (#5040 design §1.3.)
 *
 * ## The second source: the package registry
 *
 * The metadata service holds what the server booted with. The endpoints of a
 * package installed on the running server are read from the package registry
 * (`./package-endpoints.ts`, which judges them) into the SAME index, so there
 * is still one judge of a route. The registry is in memory and counts its own
 * changes: each match compares that counter with the one the index was built
 * at, and only a move rebuilds. The metadata service's half is cached apart, so
 * neither an unmatched request nor a package change reads a store.
 *
 * Between the two groups the name does not decide a contested route: a package
 * the server booted with keeps it against an installed one, or an app could
 * take over a route by choosing its endpoint's name. Inside each group the rule
 * above stands. A disabled package's items are left out wherever they are held,
 * so they claim nothing while it is disabled.
 *
 * Every finding is named once for as long as it holds, not once per rebuild:
 * the counter moves for changes that touch no endpoint.
 *
 * ## An outage is not a 404
 *
 * `undefined` means "no declaration owns this route". A store that cannot be
 * read must THROW — the same distinction `loadDiagnosed` draws for the
 * singular read (ADR-0110 D3), for the same reason: a miss becomes a 404, and
 * an unreachable metadata store must never masquerade as one. So the read this
 * matcher performs is deliberately NOT wrapped in a `try`/`catch`, and a
 * failed build is not cached — the next call retries against a store that may
 * have recovered.
 */

import {
  ApiEndpointSchema,
  identityFreeEndpointGateFailure,
  normalizeEndpointPath,
  type ApiEndpoint,
} from '@objectstack/spec/api';
import type { ApiEndpointMatch } from '@objectstack/spec/contracts';
import type { Logger } from '@objectstack/spec/contracts';
import {
  endpointSlot,
  readPackageEndpoints,
  type EndpointClaim,
  type EndpointPackageRegistry,
} from './package-endpoints.js';
import { storedItemPackageId } from './package-slotted-store.js';
import { peelStoredEnvelope, storedItemName } from './stored-envelope.js';

/**
 * Upper-case a request verb so `method` compares case-insensitively.
 */
export function normalizeEndpointMethod(method: string): string {
  return String(method ?? '').toUpperCase();
}

/**
 * Trim exactly one trailing slash, never from a lone `/`.
 *
 * Applied to BOTH the stored declaration and the query, so the two sides can
 * never disagree about which form is canonical — and re-exported from
 * `@objectstack/spec/api`, which OWNS the rule (#5040 E7), rather than
 * re-implemented here. The publish gate that rejects two endpoints claiming the
 * same METHOD + path must normalize exactly as this matcher does, or a stack
 * could publish a duplicate the index then silently resolves to one winner.
 */
export { normalizeEndpointPath };

/** The index key for a normalized method+path pair. */
export function endpointIndexKey(method: string, path: string): string {
  return `${normalizeEndpointMethod(method)} ${normalizeEndpointPath(path)}`;
}

/** The lazily-built lookup: `"METHOD /path"` → parsed endpoint. */
export type EndpointIndex = ReadonlyMap<string, ApiEndpoint>;

export interface EndpointMatcherDeps {
  /**
   * Enumerate the stored `api` metadata items.
   *
   * MUST reject when the store cannot be read. Resolving with `[]` on a failed
   * read would turn an outage into "nothing is declared", i.e. into a 404 —
   * precisely what the contract forbids. See `MetadataManager.listForIndex`.
   */
  listApiItems(): Promise<unknown[]>;
  /**
   * The package registry of this kernel, or `undefined` when it has none. Asked
   * on every match, because the engine may register after the metadata service.
   */
  packageRegistry?(): EndpointPackageRegistry | undefined;
  logger: Logger;
}

/**
 * Build the METHOD→path→endpoint index from raw stored items, and from the
 * packages `registry` records when one is given.
 *
 * Exported for tests and for any future occupant of the `metadata` slot that
 * wants the same load-time discipline without inheriting `MetadataManager`.
 */
export function buildEndpointIndex(
  items: readonly unknown[],
  logger: Pick<Logger, 'error'>,
  registry?: EndpointPackageRegistry,
): EndpointIndex {
  const claims = new Map<string, EndpointClaim>();
  const held = new Set<string>();

  for (const item of items) {
    // [#5309] Envelope OFF before the body parse. A stored row carries the
    // metadata layer's bookkeeping (`packageId`, `state`, …) which is not
    // endpoint vocabulary; `ApiEndpointSchema` judges the authored body and
    // nothing else. See `stored-envelope.ts` for why this is the fix rather
    // than teaching the vocabulary two storage keys.
    const peeled = peelStoredEnvelope(item);
    const packageId = storedItemPackageId(item);
    held.add(endpointSlot(packageId, storedItemName(peeled)));
    if (registry?.isPackageDisabled(packageId)) continue;
    const parsed = ApiEndpointSchema.safeParse(peeled.body);
    if (!parsed.success) {
      // LOUD skip (contract: "MUST skip (loudly) any stored item that fails to
      // parse rather than returning a half-valid shape"). Name the item so the
      // author can find it; say what the consequence is.
      const declaredName = storedItemName(peeled) ?? '<unnamed>';
      logger.error(
        `[EndpointMatcher] stored api item '${declaredName}' does not satisfy ApiEndpointSchema — ` +
          `it is EXCLUDED from endpoint matching and its declared route will answer 404. ` +
          `Fix the declaration (or remove it); the endpoint index never serves a half-valid shape.`,
        undefined,
        { issues: parsed.error.issues },
      );
      continue;
    }

    const endpoint = parsed.data;

    // [#5189, #5040 E7b] Second door: the identity-free publish gates. A stored
    // item that never passed publish is excluded rather than served — see the
    // module header for why D6 in particular cannot be left to the runtime.
    const gateFailure = identityFreeEndpointGateFailure(endpoint);
    if (gateFailure) {
      logger.error(
        `[EndpointMatcher] stored api item '${endpoint.name}' was stored WITHOUT passing the ` +
          `endpoint publish gates (ADR-0121) — it is EXCLUDED from endpoint matching and ` +
          `its declared route will answer 404. Republish it through a gated path (a stack artifact, ` +
          `or \`publishPackage\` with the package's \`manifest.namespace\`); a direct metadata write ` +
          `is not a publish. Gate failure: ${gateFailure.message}`,
        undefined,
        { name: endpoint.name, issue: { path: gateFailure.path, message: gateFailure.message } },
      );
      continue;
    }

    claimRoute(claims, { endpoint, packageId, installed: false }, logger);
  }

  if (registry) {
    for (const claim of readPackageEndpoints(registry, held, logger)) claimRoute(claims, claim, logger);
  }

  return new Map([...claims].map(([key, claim]) => [key, claim.endpoint]));
}

/** Give `challenger` its route, or resolve it against the holder: see "Duplicate claims" in the module header. */
function claimRoute(claims: Map<string, EndpointClaim>, challenger: EndpointClaim, logger: Pick<Logger, 'error'>): void {
  const key = endpointIndexKey(challenger.endpoint.method, challenger.endpoint.path);
  const incumbent = claims.get(key);
  if (!incumbent) {
    claims.set(key, challenger);
    return;
  }

  // Deterministic + loud. Between the groups the booted package wins; inside
  // one, the lexicographically-first `name`. `<` (not `<=`) keeps the
  // first-seen entry when names are equal, so the rule is total even in the
  // degenerate case.
  const acrossGroups = challenger.installed !== incumbent.installed;
  const challengerWins = acrossGroups
    ? incumbent.installed
    : challenger.endpoint.name < incumbent.endpoint.name;
  const winner = challengerWins ? challenger : incumbent;
  const loser = challengerWins ? incumbent : challenger;
  if (challengerWins) claims.set(key, challenger);

  const rule = acrossGroups
    ? `the rule is that an installed package ('${loser.packageId}') never takes a route from what the server ` +
      `booted with ('${winner.packageId ?? 'the server itself'}'), whatever the names`
    : `the rule is lexicographically-first \`name\` wins, chosen so every node and every ` +
      `boot resolves it identically`;
  logger.error(
    `[EndpointMatcher] duplicate endpoint claim on '${key}': api items '${incumbent.endpoint.name}' and ` +
      `'${challenger.endpoint.name}' both declare it. '${winner.endpoint.name}' KEEPS the route and ` +
      `'${loser.endpoint.name}' is IGNORED — ${rule}. Rename or repath '${loser.endpoint.name}' to make it reachable.`,
    undefined,
    { key, winner: winner.endpoint.name, ignored: loser.endpoint.name, winnerPackage: winner.packageId, ignoredPackage: loser.packageId },
  );
}

/**
 * Lazy, invalidating endpoint index.
 *
 * Built on the first {@link match} call and rebuilt on the next call after any
 * {@link invalidate} or any change of the package registry. Endpoint counts are single- to triple-digit, so a whole
 * rebuild is cheaper than per-item bookkeeping and cannot drift from the store.
 */
export class EndpointMatcher {
  private readonly deps: EndpointMatcherDeps;
  /** Resolved index and the registry state it was built from, or `undefined` while dirty. */
  private built?: { index: EndpointIndex; registry?: EndpointPackageRegistry; revision?: number };
  /** The metadata service's half: read once per {@link invalidate}, shared by concurrent requests. */
  private stored?: Promise<unknown[]>;
  /** What the last build said, so a finding that still holds is not said again. */
  private reported: ReadonlySet<string> = new Set();

  constructor(deps: EndpointMatcherDeps) {
    this.deps = deps;
  }

  /** Mark the index stale; the next {@link match} rebuilds it. */
  invalidate(): void {
    this.built = undefined;
    this.stored = undefined;
  }

  /**
   * Resolve `method`+`path` to the owning declaration.
   *
   * @returns the parsed endpoint plus `params: {}`, or `undefined` on a miss.
   * @throws whatever the store read threw — an outage is never a miss.
   */
  async match(query: { path: string; method: string }): Promise<ApiEndpointMatch | undefined> {
    const index = this.currentIndex() ?? (await this.buildIndex());
    const endpoint = index.get(endpointIndexKey(query.method, query.path));
    if (!endpoint) return undefined;
    // `params` is always {} in 17.x — the frozen vocabulary defines no path
    // template syntax. See ApiEndpointMatch.params.
    return { endpoint, params: {} };
  }

  /** The index, while neither half has moved since it was built. */
  private currentIndex(): EndpointIndex | undefined {
    if (!this.built) return undefined;
    const registry = this.deps.packageRegistry?.();
    return this.built.registry === registry && this.built.revision === registry?.revision ? this.built.index : undefined;
  }

  private async buildIndex(): Promise<EndpointIndex> {
    const read = (this.stored ??= this.deps.listApiItems());
    let items: unknown[];
    try {
      items = await read;
    } catch (error) {
      // Rethrown: a store read failure surfaces as an outage, never as a 404.
      // And never cached: the next request retries against a store that may
      // have recovered.
      if (this.stored === read) this.stored = undefined;
      throw error;
    }

    // Nothing below awaits, so an index is never built from half of a package
    // change, and a request that is matching keeps the whole index it holds.
    // A concurrent request may have built it while this one waited.
    const current = this.currentIndex();
    if (current) return current;

    const registry = this.deps.packageRegistry?.();
    const said = new Set<string>();
    const logger: Pick<Logger, 'error'> = {
      error: (message, error, meta) => {
        said.add(message);
        if (!this.reported.has(message)) this.deps.logger.error(message, error, meta);
      },
    };
    const index = buildEndpointIndex(items, logger, registry);
    this.reported = said;
    // Only publish the result if no invalidation raced us mid-read.
    if (this.stored === read) this.built = { index, registry, revision: registry?.revision };
    return index;
  }
}
