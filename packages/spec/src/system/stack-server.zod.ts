// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `defineStack({ server })` — the authorable server-facing configuration.
 *
 * ## Why this is NOT `HttpServerConfigSchema`
 *
 * `system/http-server.zod.ts` used to declare nine keys (`port`, `host`,
 * `cors`, `requestTimeout`, `bodyLimit`, `compression`, `security`, `static`,
 * `trustProxy`). #4938 measured them: **none had a runtime reader and none was
 * reachable from any authoring surface** — `stack.zod.ts` had no `server:` key,
 * so the whole shape was unwritable as well as unread. Mounting it wholesale
 * here would have made eight dead keys authorable in one move, which is the
 * declared-≠-enforced defect (Prime Directive #10) manufactured on purpose.
 *
 * So this schema is deliberately NARROW: it carries only keys an executor
 * actually consumes, and it grows one key at a time, each arriving with its
 * consumer. Today that is exactly two:
 *
 * | key | consumed by |
 * |---|---|
 * | `security.rateLimit` | `createDispatcherPlugin` → the inbound token bucket (`@objectstack/runtime` `security/inbound-rate-limit.ts`) — an over-budget caller gets `429` + `Retry-After` |
 * | `trustProxy` | the same limiter's IP resolution — see below; the trusted-network form {@link TrustedProxyNetworksSchema} |
 *
 * The other seven `HttpServerConfigSchema` keys were RETIRED with the shape
 * that carried them (#4938, ADR-0049 enforce-or-remove): unreachable *and*
 * unread, they were the cleanest remove candidate in the ledger, and their
 * prescriptions now live in the `guidance` maps below — the only place an
 * author can write a server key is also the only place that has to answer for
 * one. Adding one here without an executor re-opens the hole this narrowness
 * exists to close.
 *
 * `cors` is the registered exception-in-waiting: the 2026-08-04 ruling named it
 * the FIRST per-key admission candidate for this shape, because embedding
 * (`example-embed-objectql`) is a real scenario with real pull. When that work
 * is scheduled it arrives the #4910 way — key and executor in one change — not
 * by un-retiring a declaration.
 *
 * ## What `server:` is NOT for
 *
 * **Deployment knobs stay on the CLI.** There is no `server.port` / `server.host`
 * on purpose: the listening socket is a property of *where* a stack runs, not of
 * the stack itself, and it is already owned by `objectstack serve -p <port>` /
 * `PORT`. Two authorities for one number is how a config becomes advisory. If a
 * future need does add `server.port`, the precedence is settled in advance and
 * recorded here so it cannot be re-litigated per-caller: **the CLI flag wins over
 * `server:`, and `server:` wins over the built-in default** — an operator
 * overriding a port at the command line must not be silently overruled by a file
 * baked into the artifact.
 *
 * Related: #4910 (this seam), #4937 (the limiter that documented an execution
 * chain it never had), #4936 (the declarative `apis:` surface as it stood while
 * nothing executed it: vocabulary kept, a non-empty array rejected outright) and
 * #5040 — the executor that ended that state. From protocol 17 a declared
 * endpoint is LIVE behind five per-endpoint publish gates, and its own
 * `rateLimit` is enforced by the endpoint policy chain against a bucket keyed in
 * a separate namespace, so an endpoint budget and the server-level budget
 * declared here meter INDEPENDENTLY rather than sharing a counter. The upgrade
 * checklist for that flip is the `declarative-apis-endpoints-live` entry of the
 * protocol upgrade guide. ADR-0069 D2 (shared counters), ADR-0049 (enforce or
 * remove).
 */

import { z } from 'zod';

import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { RateLimitConfigSchema } from '../shared/http.zod';

/**
 * `server.security.rateLimit` — the shared {@link RateLimitConfigSchema}, plus
 * the two bounds this surface refuses.
 *
 * The shape is reused verbatim rather than retyped, so there is no fourth
 * rate-limit shape in the repo and no drift to police — #4686 opened on there
 * already being three.
 *
 * ⚠️ **It reuses the shared schema, not the shared schema's `.shape`, and that
 * is the whole of this declaration.** Building `strictObject(…,
 * RateLimitConfigSchema.shape)` here is what put ONE declaration in front of TWO
 * emitted defs — this closed one and `shared/RateLimitConfig`, which was a plain
 * open `z.object` — so the `guidance` entries below were delivered on
 * `server.security.rateLimit` and silently dropped on every bare mount of the
 * same shape. The strictness and the tables moved to the shared schema
 * (`shared/http.zod.ts`), where both defs inherit them; declaring a SECOND
 * `strictObject` over the same shape object would restore the two-declaration
 * ambiguity in the other direction, where the declaration match resolves to
 * neither. What is left here is what is genuinely server-only: the bounds.
 */
export const ServerRateLimitConfigSchema = lazySchema(() => RateLimitConfigSchema.superRefine((value, ctx) => {
  // The shared shape declares `.int()` but no lower bound, so `0` and negatives
  // parse. They are not budgets: `maxRequests: 0` rejects every request
  // including your own health checks, and either zero makes the derived refill
  // rate undefined (`maxRequests / (windowMs / 1000)`).
  //
  // Rejecting HERE rather than at boot is the point (#4910 axis 2): an AI-
  // authored stack finds out at `defineStack`, in the file it is writing, with
  // the fix in the message — not from a 429 storm, and not from a boot log
  // nobody reads. The runtime derivation keeps its own guard for callers that
  // build a budget programmatically; this is the one authors hit.
  if (value.maxRequests <= 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['maxRequests'],
      message:
        `maxRequests must be greater than 0 (got ${value.maxRequests}). A zero budget rejects every request; `
        + 'to turn rate limiting off set `enabled: false`.',
    });
  }
  if (value.windowMs <= 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['windowMs'],
      message:
        `windowMs must be greater than 0 (got ${value.windowMs}). It is the budget window in MILLISECONDS — `
        + '60000 is one minute.',
    });
  }
}));

export type ServerRateLimitConfig = z.input<typeof ServerRateLimitConfigSchema>;
/** Post-parse shape of {@link ServerRateLimitConfig} — defaults applied, transforms run (ADR-0122). */
export type ServerRateLimitConfigParsed = z.infer<typeof ServerRateLimitConfigSchema>;

/**
 * `server.security` — security configuration consumed by the inbound seam.
 */
export const StackServerSecuritySchema = lazySchema(() => strictObject(
  {
    surface: 'server.security',
    history:
      'This key is new in v17 and strict from birth — an unknown key here was never accepted.',
    guidance: {
      helmet:
        'Not authorable here. Response hardening headers are configured on the dispatcher plugin '
        + '(`securityHeaders`), which is on by default — see `buildSecurityHeaders` in @objectstack/runtime.',
      cors:
        'Not authorable here. CORS is owned by the transport adapter and configured by '
        + 'OS_CORS_ORIGIN / OS_CORS_CREDENTIALS / OS_CORS_MAX_AGE.',
    },
  },
  {
    /**
     * Global inbound rate limit. `enabled: false` (the default) leaves every
     * request unmetered; `enabled: true` arms a token bucket in front of every
     * route this server mounts.
     */
    rateLimit: ServerRateLimitConfigSchema.optional().describe(
      'Global inbound rate limit. When `enabled`, every inbound request consumes from a token bucket derived from '
      + 'this budget (capacity = `maxRequests`, refill = `maxRequests / (windowMs / 1000)` tokens per second); an '
      + 'empty bucket answers 429 with a `Retry-After` header. The bucket is keyed by the RESOLVED PRINCIPAL, '
      + 'falling back to the caller IP for anonymous traffic — so one abusive session cannot exhaust another '
      + "user's budget, and credential-stuffing traffic (which has no principal yet) is still metered per source. "
      + 'See `server.trustProxy` for how that IP is determined. `objectstack serve` applies it to the server it '
      + "mounts; a server built with `@objectstack/hono`'s `createHonoApp` takes the same budget as that app's "
      + '`rateLimit` option.',
    ),
  },
));

export type StackServerSecurity = z.input<typeof StackServerSecuritySchema>;
/** Post-parse shape of {@link StackServerSecurity} — defaults applied, transforms run (ADR-0122). */
export type StackServerSecurityParsed = z.infer<typeof StackServerSecuritySchema>;

/**
 * One `server.trustProxy.networks` entry: an IP address or a CIDR range, IPv4
 * or IPv6 — the spelling an ADR-0069 D5 `allowed_ip_ranges` entry takes — and
 * never a range wider than {@link TRUSTED_RANGE_FLOOR}. Two authoring-time
 * patterns, checked in order, each stopping the entry's checks when it fails:
 * {@link TRUSTED_NETWORK_SHAPE} (an address or a CIDR range at all) and
 * {@link TRUSTED_NETWORK_ENTRY} (the same, within the floor), so a well-formed
 * range that is too wide meets the floor sentence, not the shape one, and the
 * published JSON Schema carries both. An IPv4-mapped IPv6 range that passes
 * both is held to the IPv4 floor by {@link trustedRangeProblem}. The runtime's
 * own reading of a range (`readTrustProxy` in
 * `@objectstack/plugin-auth/client-address`) applies the same floor and refuses
 * at boot what passes the shape but names no range (an address with a port),
 * so an entry is never silently dropped.
 */
const IPV4_OCTET = '(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
const IPV4_ADDRESS = `${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}`;
const IPV6_ADDRESS = '[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*';
const TRUSTED_NETWORK_SHAPE = new RegExp(
  `^(?:${IPV4_ADDRESS}(?:/(?:3[0-2]|[12]?[0-9]))?|${IPV6_ADDRESS}(?:/(?:12[0-8]|1[01][0-9]|[1-9]?[0-9]))?)$`,
);
const TRUSTED_NETWORK_ENTRY = new RegExp(
  `^(?:${IPV4_ADDRESS}(?:/(?:3[0-2]|[12][0-9]|[89]))?|${IPV6_ADDRESS}(?:/(?:12[0-8]|1[01][0-9]|[1-9][0-9]|[7-9]))?)$`,
);

/**
 * The narrowest prefix length a trusted range may have, by family: an IPv4
 * range is `/8` or narrower; an IPv6 range `/7` or narrower, so the IPv6
 * internal ranges (`fc00::/7`, `fe80::/10`, `::1/128`) stay writable. An
 * IPv4-mapped IPv6 entry (`::ffff:10.0.0.0/8`) is the IPv4 range it maps, its
 * prefix length read as an IPv4 one (`readTrustProxy` reads it so), and a
 * prefix length past 32 on one names no range. A bare address is `/32` or
 * `/128`. The runtime holds the same floor (`readTrustProxy`). The prefix
 * alternatives of {@link TRUSTED_NETWORK_ENTRY} spell these two numbers. The
 * floor narrows 19.0.0's trusted-network form (any prefix length), with the
 * migration entry `trust-proxy-range-floor`.
 */
const TRUSTED_RANGE_FLOOR = { ipv4: 8, ipv6: 7 } as const;

/** The rule sentence an entry wider than {@link TRUSTED_RANGE_FLOOR} is refused with. ⛔ Runtime text. */
const TRUSTED_RANGE_TOO_WIDE =
  `is wider than a trusted range may be: an IPv4 range is /${TRUSTED_RANGE_FLOOR.ipv4} or narrower and an IPv6 `
  + `range /${TRUSTED_RANGE_FLOOR.ipv6} or narrower (an IPv4-mapped IPv6 range takes the IPv4 rule). List the `
  + 'proxies\' own addresses or ranges.';

/** Expand an IPv6 literal to its eight 16-bit groups, or `null`. An embedded IPv4 tail is two groups. */
function ipv6Groups(text: string): number[] | null {
  const halves = text.toLowerCase().split('::');
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (part === '') return [];
    const pieces = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i]!;
      if (piece.includes('.')) {
        const octets = piece.split('.').map(Number);
        if (i !== pieces.length - 1 || octets.length !== 4 || octets.some((o) => !(o >= 0 && o <= 255))) return null;
        out.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
      } else if (/^[0-9a-f]{1,4}$/.test(piece)) {
        out.push(parseInt(piece, 16));
      } else {
        return null;
      }
    }
    return out;
  };
  const head = groups(halves[0]!);
  const tail = halves.length === 2 ? groups(halves[1]!) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const elided = 8 - head.length - tail.length;
  return elided < 1 ? null : [...head, ...new Array<number>(elided).fill(0), ...tail];
}

/**
 * The IPv4-mapped half of the floor, for one entry that passed
 * {@link TRUSTED_NETWORK_SHAPE} and {@link TRUSTED_NETWORK_ENTRY} (which holds
 * every other entry to the floor, and refuses a mapped `/0`–`/6` alone):
 * `undefined` when it stands, else the issue message. A mapped range's prefix
 * length is an IPv4 one. An IPv6 base this reading cannot expand is left to
 * the runtime's reading, which refuses it.
 */
function trustedRangeProblem(entry: string): string | undefined {
  const slash = entry.indexOf('/');
  if (slash === -1 || !entry.includes(':')) return undefined;
  const groups = ipv6Groups(entry.slice(0, slash));
  if (!groups || !(groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff)) return undefined;
  const prefix = Number(entry.slice(slash + 1));
  if (prefix > 32) {
    return 'is not an IP address or a CIDR range: an IPv4-mapped IPv6 range takes an IPv4 prefix length, at most 32.';
  }
  return prefix < TRUSTED_RANGE_FLOOR.ipv4 ? TRUSTED_RANGE_TOO_WIDE : undefined;
}

/**
 * `server.trustProxy`'s trusted-network form: the proxies this deployment
 * runs, and the one header they set. A forwarded header is believed only from
 * a transport peer inside `networks`; `X-Forwarded-For` is then read from the
 * RIGHT, past every hop inside `networks`, and the first entry outside them is
 * the client. It stays sound behind a proxy that appends to `X-Forwarded-For`
 * rather than overwriting it.
 */
export const TrustedProxyNetworksSchema = lazySchema(() => strictObject(
  {
    surface: 'the `server.trustProxy` trusted-network form',
    history: 'This form is new and strict from birth — an unknown key here was never accepted.',
    guidance: {
      hops:
        'Not authorable. A count of trusted hops is not a form `server.trustProxy` takes: list the proxies '
        + 'themselves in `networks`, so a hop is trusted for what it is, not for where it stands in the header.',
      trustedProxies: 'Not authorable — write the proxies\' addresses or ranges as `networks`.',
    },
  },
  {
    networks: z.array(
      z.string().regex(TRUSTED_NETWORK_SHAPE, {
        message:
          'is not an IP address or a CIDR range. Each entry is an address, or an address, "/" and a prefix length '
          + '(e.g. "10.20.0.0/28", "192.0.2.7", "2001:db8::10").',
        abort: true,
      }).regex(TRUSTED_NETWORK_ENTRY, { message: TRUSTED_RANGE_TOO_WIDE, abort: true }).superRefine((entry, ctx) => {
        const problem = trustedRangeProblem(entry);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
    ).min(1, { message: 'lists at least one proxy address or range' }).describe(
      'The addresses or CIDR ranges (IPv4 or IPv6) of the reverse proxies this deployment runs, and nothing else. A '
      + 'forwarded header is believed only when the connection comes from inside these networks, and the walk of '
      + '`X-Forwarded-For` skips every hop inside them: EVERY address inside them is taken for a proxy, so a range '
      + 'clients connect from does not belong here. A range wider than /8 (IPv4) or /7 (IPv6) is refused; an '
      + 'IPv4-mapped IPv6 range takes the IPv4 rule.',
    ),
    header: z.enum(['x-forwarded-for', 'x-real-ip']).default('x-forwarded-for').describe(
      'The one header those proxies set. `x-forwarded-for` (the default) is read right to left past the trusted '
      + 'hops; `x-real-ip` is read only when named here. The other header is never believed under this form.',
    ),
  },
));

export type TrustedProxyNetworks = z.input<typeof TrustedProxyNetworksSchema>;
/** Post-parse shape of {@link TrustedProxyNetworks} — defaults applied, transforms run (ADR-0122). */
export type TrustedProxyNetworksParsed = z.infer<typeof TrustedProxyNetworksSchema>;

/**
 * The prescription `server.trustProxy: true` meets (refused within protocol 19,
 * with the migration entry `trust-proxy-true-refused`).
 * It names no release number.
 *
 * `server.trustProxy` names the trusted proxy networks. The boolean `true`
 * named none, so it leaves the vocabulary; `false` (believe no forwarded
 * header, the default) stays. There is no mechanical rewrite: which addresses
 * the deployment's proxies have is the operator's to state, and no range
 * written on their behalf could be right. So the sentence names no
 * `os migrate meta` command: the entry carries no edit for the tool to list
 * (the `precision: 0` refusal in `data/field.zod.ts` is the same shape), and
 * the runtime's boot refusal (`readTrustProxy`) says the same.
 *
 * ⛔ Runtime text — no tracker numbers (`check:doc-authoring`).
 */
const TRUST_PROXY_TRUE_REFUSED =
  '`server.trustProxy: true` is refused: `server.trustProxy` names the trusted proxy '
  + 'networks. Write `{ networks: [\'10.20.0.0/28\'] }` listing the addresses or CIDR ranges of the reverse proxies '
  + 'this deployment runs (with `header: \'x-real-ip\'` when they set that header instead of X-Forwarded-For), or '
  + 'leave the key out to identify every caller by the connection\'s own peer address.';

/**
 * The `server:` block of a stack definition.
 */
export const StackServerConfigSchema = lazySchema(() => strictObject(
  {
    surface: 'the stack `server` block',
    history:
      'This key is new in v17 and strict from birth — an unknown key here was never accepted.',
    guidance: {
      port:
        'Not authorable. The listening port belongs to the deployment, not the stack — pass '
        + '`objectstack serve -p <port>` or set PORT. (`HttpServerConfig.port` was retired in v17,.)',
      host:
        'Not authorable. The bind address belongs to the deployment, not the stack — pass it to '
        + '`objectstack serve`. (`HttpServerConfig.host` was retired in v17,.)',
      cors:
        'Not authorable here. CORS is owned by the transport adapter and configured by '
        + 'OS_CORS_ORIGIN / OS_CORS_CREDENTIALS / OS_CORS_MAX_AGE. (`HttpServerConfig.cors` was retired in '
        + 'v17; it is the registered first candidate for a `server.cors` key, which will arrive with '
        + 'its executor.)',
      compression:
        'Not authorable — nothing reads it. `HttpServerConfig.compression` was retired in v17 '
        + 'rather than mounted here; response compression is the transport adapter\'s concern.',
      requestTimeout:
        'Not authorable — nothing reads it. `HttpServerConfig.requestTimeout` was retired in v17 '
        + 'rather than mounted here.',
      bodyLimit:
        'Not authorable — nothing reads it. `HttpServerConfig.bodyLimit` was retired in v17 '
        + 'rather than mounted here.',
      static:
        'Not authorable. Static mounts are configured on the transport plugin (`staticMounts`). '
        + '(`HttpServerConfig.static` was retired in v17,.)',
    },
  },
  {
    security: StackServerSecuritySchema.optional().describe(
      'Server-level security configuration. Today: the global inbound rate limit.',
    ),

    /**
     * Whether, and from whom, an `X-Forwarded-For` / `X-Real-IP` header may be
     * believed: `false` (never), or the trusted-network form
     * {@link TrustedProxyNetworksSchema} (only from the proxies it names). The
     * bare `true` is refused with {@link TRUST_PROXY_TRUE_REFUSED}.
     *
     * This is a SECURITY declaration, not a convenience toggle. A forwarded
     * header is caller input unless a proxy the operator runs set it, so
     * believing it is an act of authorship — the operator naming the proxies
     * it comes from (the trusted-network form) — and never a default.
     *
     * Three consumers apply one rule, `resolveClientAddress` from
     * `@objectstack/plugin-auth/client-address`: the runtime's inbound rate
     * limiter; the endpoint policy chain's per-endpoint rate limiter, for
     * every declared endpoint whose own `rateLimit` is enabled, whether or not
     * the server-level budget is; and `AuthPlugin` (passed this value by
     * `objectstack serve`), whose ADR-0069 D5 IP allow-list and D7
     * `last_login_ip` audit use the address it establishes.
     */
    trustProxy: z.union([z.literal(false), TrustedProxyNetworksSchema], {
      error: (issue) => (typeof issue.input === 'boolean' ? TRUST_PROXY_TRUE_REFUSED : undefined),
    }).default(false).describe(
      'Believe `X-Forwarded-For` / `X-Real-IP` when identifying a caller, in the trusted-network form '
      + "`{ networks: ['10.20.0.0/28'], header: 'x-forwarded-for' }`: the header is believed only from a connection "
      + 'inside `networks`, which lists the address of each reverse proxy you control and never a range clients '
      + 'connect from, since every address inside it is taken for a proxy; `X-Forwarded-For` is read from the right, '
      + 'past them, so it stays sound behind a proxy that appends to the header. `true` is refused: name the proxies. '
      + "Left `false` (the default) the caller IP is the transport's own peer address, which a client cannot forge. "
      + 'One client-address rule, three consumers: the '
      + 'inbound rate limiter when `server.security.rateLimit.enabled` is set; the per-endpoint rate limiter of every '
      + 'declared endpoint (`apis:`) whose own `rateLimit` is enabled, whether or not the server-level one is; and the '
      + 'authentication plugin, whose IP allow-list (`allowed_ip_ranges`) judges and whose login audit stamps '
      + '(`last_login_ip`) the same address.',
    ),
  },
));

export type StackServerConfig = z.input<typeof StackServerConfigSchema>;
/** Post-parse shape of {@link StackServerConfig} — defaults applied, transforms run (ADR-0122). */
export type StackServerConfigParsed = z.infer<typeof StackServerConfigSchema>;
