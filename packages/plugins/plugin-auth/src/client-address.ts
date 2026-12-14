// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The client-address trust rule: the ONE answer to "which address made this
 * request", for every consumer that keys a decision on it.
 *
 * ## The rule
 *
 *  - Forwarded headers are believed **only** when the deployment declares
 *    `server.trustProxy`. Untrusted, those headers are caller input, and a
 *    decision keyed on them is a decision the caller makes.
 *  - The trusted-network form, `server.trustProxy: { networks, header }`,
 *    believes them only from a transport peer inside `networks`. The header it
 *    names is then read: `X-Forwarded-For` (the default), every header line
 *    merged, walked right to left past each hop inside `networks`, the first
 *    entry outside them being the client; or `X-Real-IP`, read only when the
 *    form names it. A peer outside `networks` is the client itself.
 *  - `server.trustProxy` names the trusted proxy networks: the bare `true`
 *    is refused at boot by {@link readTrustProxy}, the one reading of the
 *    declaration, and a `true` handed to {@link resolveClientAddress} without
 *    that reading believes no header.
 *  - Otherwise the address is the transport's own peer address
 *    (`IHttpRequest.remoteAddress`, `@objectstack/spec` `contracts/http-server.ts`),
 *    which a client cannot influence.
 *  - Neither available ⇒ `undefined`: the address is UNDETERMINED. This never
 *    fabricates a value and never substitutes a header for the peer silently.
 *    What "undetermined" means is each consumer's own deliberate decision, made
 *    where the consumer is: the inbound rate limiter keys one shared bucket
 *    (over-throttling rather than failing open), and the ADR-0069 D5 allow-list
 *    refuses the request. A trusted hop that reports an entry which is not an
 *    address establishes none.
 *
 * ## Consumers (each hands over the same three facts)
 *
 *  - `@objectstack/runtime` `security/inbound-rate-limit.ts` `resolveRateLimitKey`:
 *    the key of an anonymous caller's bucket.
 *  - `AuthManager.resolveClientAddress` (this package): the address the
 *    ADR-0069 D5 allow-list judges and the D7 login audit stamps as
 *    `last_login_ip` — and the only address `AuthManager.handleRequest` hands
 *    the vendored auth library's own reader (`client-address-vendor.ts`).
 *
 * ## Why it lives here
 *
 * `@objectstack/runtime` depends on this package (it already counts through the
 * `./rate-limit-storage` entry), so the rule cannot stay in the runtime and be
 * read from plugin-auth: that would close a dependency cycle. It moved here
 * unchanged and the runtime imports it back. It is published as its own
 * `./client-address` subpath entry, like `./rate-limit-storage`, so the runtime
 * reaches it without loading the better-auth family (see `tsup.config.ts`).
 * ⛔ Keep this module free of imports: a value import here becomes a load-time
 * dependency of every consumer of the entry. The one exception is internal
 * and itself import-free: the one reading of an address range, from
 * `./ip-range.ts`, which the allow-list gate shares.
 */

// ADR-0069 D5 — the one reading of an address and of a range, shared with the
// allow-list gate, so a trusted network matches exactly as an allow-list entry.
import { ipMatchesRange, parseIpRange } from './ip-range.js';

/** The headers the trusted-network form of `server.trustProxy` may name, lower-cased. */
export const TRUSTED_PROXY_HEADERS = Object.freeze(['x-forwarded-for', 'x-real-ip'] as const);

/** One of {@link TRUSTED_PROXY_HEADERS}. */
export type TrustedProxyHeader = (typeof TRUSTED_PROXY_HEADERS)[number];

/**
 * The trusted-network form of `server.trustProxy`, as authored: the proxies
 * this deployment runs, and the one header they set.
 */
export interface TrustedProxyNetworks {
  /**
   * The transport peers whose forwarded header is believed, and the hops the
   * walk of that header skips: each an address or a CIDR range, IPv4 or IPv6,
   * read as the ADR-0069 D5 allow-list reads its entries (`./ip-range.ts`).
   * EVERY address inside them is taken for a proxy hop, so they name the
   * proxies' own addresses, never a range clients connect from. A range
   * wider than {@link TRUSTED_RANGE_FLOOR} is refused.
   */
  readonly networks: readonly string[];
  /** The header those proxies set; `x-forwarded-for` when absent. */
  readonly header?: TrustedProxyHeader;
}

/**
 * The narrowest prefix length a trusted range may have, by family: an IPv4
 * range is `/8` or narrower; an IPv6 range `/7` or narrower, so the IPv6
 * internal ranges (`fc00::/7`, `fe80::/10`, `::1/128`) stay accepted. An
 * IPv4-mapped IPv6 entry is the IPv4 range it maps, its prefix length read as
 * an IPv4 one (`./ip-range.ts`), so the IPv4 floor applies to it; a mapped
 * entry with a prefix length past 32 names no range. A bare address is `/32`
 * or `/128`. The schema (`TrustedProxyNetworksSchema` in `@objectstack/spec`)
 * holds the same floor.
 */
const TRUSTED_RANGE_FLOOR = Object.freeze({ ipv4: 8, ipv6: 7 } as const);

/** Is `entry` a range wider than {@link TRUSTED_RANGE_FLOOR}? An entry that names no range is not. */
function widerThanFloor(entry: unknown): boolean {
  const range = parseIpRange(entry);
  if (!range) return false;
  return range.bits < ('v4' in range ? TRUSTED_RANGE_FLOOR.ipv4 : TRUSTED_RANGE_FLOOR.ipv6);
}

/**
 * `server.trustProxy` as the rule reads it ({@link readTrustProxy}): `false`
 * (no forwarded header believed), or the trusted-network form.
 */
export type ClientAddressTrust = false | TrustedProxyNetworks;

/** The facts the rule decides from. */
export interface ClientAddressInput {
  /** Request headers, lower-cased as every adapter delivers them. */
  headers?: Record<string, string | string[] | undefined>;
  /** The transport's peer address (`IHttpRequest.remoteAddress`). */
  remoteAddress?: string;
  /** `server.trustProxy`, as {@link readTrustProxy} reads it. */
  trustProxy: ClientAddressTrust;
}

/**
 * The refusal {@link readTrustProxy} answers `true` with: `server.trustProxy`
 * names the trusted proxy networks, and the bare `true` named none. It names
 * no `os migrate meta` command, as the schema's refusal names none: the
 * migration entry carries no edit for the tool to list.
 * ⛔ Runtime text — no tracker numbers (`check:doc-authoring`).
 */
const TRUST_PROXY_TRUE_REFUSED =
  '[server.trustProxy] `true` is refused: `server.trustProxy` names the trusted proxy networks. Declare '
  + "`{ networks: ['10.20.0.0/28'] }` listing the addresses or CIDR ranges of the reverse proxies this deployment "
  + "runs (with `header: 'x-real-ip'` when they set that header instead of X-Forwarded-For), or leave it out to "
  + "identify every caller by the connection's own peer address.";

/**
 * Read an authored `server.trustProxy` (or the option a host hands a consumer
 * of the rule) as {@link ClientAddressTrust}. An object is the trusted-network
 * form; `true` is REFUSED, loudly, naming the form to write instead; anything
 * else is `false`, as an undeclared value always was. Every reader of the
 * declaration reads it through this function at boot, so the trusted-network
 * form reaches every consumer of the rule and `true` starts none of them.
 *
 * An object that is not a well-formed trusted-network form is REFUSED, loudly,
 * naming what is wrong: `networks` must be a non-empty list whose every entry
 * is an address or a CIDR range no wider than {@link TRUSTED_RANGE_FLOOR},
 * `header` (default `x-forwarded-for`) one of
 * {@link TRUSTED_PROXY_HEADERS}, and no other key is read. A dropped entry
 * would trust fewer hops than declared, and a dropped form would trust none,
 * and neither would say so.
 */
export function readTrustProxy(value: unknown): ClientAddressTrust {
  if (value === true) throw new Error(TRUST_PROXY_TRUE_REFUSED);
  if (value === null || typeof value !== 'object') return false;
  const refuse = (problem: string): never => {
    throw new Error(
      `[server.trustProxy] invalid trusted-network form: ${problem}. Write it as `
        + "{ networks: ['10.20.0.0/28', '2001:db8::10'], header: 'x-forwarded-for' }: `networks` lists the "
        + "addresses or CIDR ranges of the proxies this deployment runs, and nothing else (every address inside "
        + "them is taken for a proxy), and `header` is 'x-forwarded-for' (the default) or 'x-real-ip', the one "
        + 'header those proxies set.',
    );
  };
  if (Array.isArray(value)) refuse('it is a list, not an object carrying `networks`');
  const form = value as Record<string, unknown>;
  const unknownKeys = Object.keys(form).filter((key) => key !== 'networks' && key !== 'header');
  if (unknownKeys.length > 0) refuse(`unknown key(s) ${unknownKeys.map((k) => JSON.stringify(k)).join(', ')}`);
  const networks = form.networks;
  if (!Array.isArray(networks) || networks.length === 0) refuse('`networks` must be a non-empty list');
  const unreadable = (networks as unknown[]).filter((entry) => parseIpRange(entry) === null);
  if (unreadable.length > 0) {
    refuse(
      `${unreadable.map((entry) => JSON.stringify(entry) ?? String(entry)).join(', ')} `
        + `${unreadable.length === 1 ? 'is' : 'are'} not an IP address or a CIDR range`,
    );
  }
  const tooWide = (networks as unknown[]).filter(widerThanFloor);
  if (tooWide.length > 0) {
    refuse(
      `${tooWide.map((entry) => JSON.stringify(entry)).join(', ')} `
        + `${tooWide.length === 1 ? 'is' : 'are'} wider than a trusted range may be: an IPv4 range is `
        + `/${TRUSTED_RANGE_FLOOR.ipv4} or narrower and an IPv6 range /${TRUSTED_RANGE_FLOOR.ipv6} or narrower (an `
        + 'IPv4-mapped IPv6 range takes the IPv4 rule)',
    );
  }
  const header = form.header === undefined ? 'x-forwarded-for' : form.header;
  if (!(TRUSTED_PROXY_HEADERS as readonly unknown[]).includes(header)) {
    refuse(`\`header\` ${JSON.stringify(header)} is not one of ${TRUSTED_PROXY_HEADERS.join(', ')}`);
  }
  return Object.freeze({
    networks: Object.freeze([...(networks as string[])]),
    header: header as TrustedProxyHeader,
  });
}

/**
 * Every entry of a header, its lines merged in arrival order: a header sent
 * as several lines is one list (RFC 9110 §5.3), so a later line is never
 * dropped in favour of an earlier one. Blank entries are dropped.
 */
function headerEntries(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string[] {
  if (!headers) return [];
  const raw = headers[name] ?? headers[name.toLowerCase()];
  const lines = (Array.isArray(raw) ? raw : [raw]).filter((line): line is string => typeof line === 'string');
  return lines
    .join(',')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Is `entry` one address (not a range), read as the allow-list reads one? */
function isAddress(entry: string): boolean {
  return !entry.includes('/') && parseIpRange(entry) !== null;
}

/**
 * Is `address` inside one of `networks`? A range wider than
 * {@link TRUSTED_RANGE_FLOOR} counts for nothing here, whoever handed it over:
 * {@link readTrustProxy} refuses it, and a value that skipped that reading is
 * held to the same floor.
 */
function insideNetworks(address: string, networks: readonly string[]): boolean {
  return networks.some((range) => !widerThanFloor(range) && ipMatchesRange(address, range));
}

/**
 * The trusted-network form: the named header, believed only from a peer inside
 * `networks`, walked right to left past every hop inside them.
 */
function believedFromTrustedNetworks(input: ClientAddressInput, trust: TrustedProxyNetworks): string | undefined {
  const peer = input.remoteAddress ? input.remoteAddress : undefined;
  if (!peer || !Array.isArray(trust.networks) || !insideNetworks(peer, trust.networks)) return peer;
  // The header defaults as authored, and is held to the closed list: a value
  // that skipped `readTrustProxy` and names any other header believes none.
  const header = trust.header ?? 'x-forwarded-for';
  if (!(TRUSTED_PROXY_HEADERS as readonly unknown[]).includes(header)) return peer;
  const entries = headerEntries(input.headers, header);
  if (entries.length === 0) return peer;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    // A trusted hop reported something that is not an address: no address is
    // established from it, and the walk does not guess past it.
    if (!isAddress(entry)) return undefined;
    if (i === 0 || !insideNetworks(entry, trust.networks)) return entry;
  }
  return undefined;
}

/**
 * The address the server has established for this request, or `undefined`
 * when it has established none. See the module header for the rule.
 */
export function resolveClientAddress(input: ClientAddressInput): string | undefined {
  // Only the trusted-network form believes a header. Anything else — `false`,
  // or a value that skipped `readTrustProxy` (a bare `true` included) — is the
  // transport's own peer address.
  const trust: unknown = input.trustProxy;
  const address = trust !== null && typeof trust === 'object' && !Array.isArray(trust)
    ? believedFromTrustedNetworks(input, trust as TrustedProxyNetworks)
    : input.remoteAddress;
  return address ? address : undefined;
}
