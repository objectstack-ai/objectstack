// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The SSO provider lifecycle: what deleting an identity provider does to the
 * people and grants that depend on it, and the one provider an email domain is
 * routed to.
 *
 * ## Deleting a provider
 *
 * `@better-auth/sso`'s `/sso/delete-provider` (1.7.12) deletes the provider row
 * and, in the same transaction, every `account` row of that provider: each user
 * who signed in through it is unlinked. Delete stays possible, because an
 * administrator retiring an identity provider must be able to (server seat 2's
 * ruling on #32085). What changes is that nobody deletes it blind:
 *
 *   - **before**, the confirmation reads {@link readSsoProviderDeleteImpact}
 *     through `GET /admin/sso/delete-impact` (the delete action's preflight):
 *     how many users the delete unlinks, how many of them have no other sign-in
 *     method linked (no password, no other provider), and the group mappings
 *     and projected grants that go with it;
 *   - **on the door itself**, the global before-hook counts the same, after the
 *     sign-in method floor and before the vendor's first write
 *     ({@link stageSsoProviderDeleteImpact}), so every caller of the vendor
 *     route is counted, not only the console. A count that cannot be read
 *     refuses the delete `503`: the answer names what was unlinked, and an
 *     unlink cannot be taken back;
 *   - **after** a delete the vendor answered `success`, the after-hook ends
 *     the sessions its sign-ins opened and removes what it left behind
 *     ({@link removeSsoProviderDependents}): the live sessions signed in
 *     through it are revoked (`sys_session.sso_provider_id`, recorded at
 *     sign-in by `sso-session-provider.ts`; `revoke_reason`
 *     {@link SSO_PROVIDER_DELETED_REVOKE_REASON}), so a user it unlinked is
 *     not left signed in until the session expires, while a session signed in
 *     any other way is left as it is; then its `sys_idp_group_mapping` rows
 *     (`source_kind: 'sso'`, `source_id` = the provider id) and the
 *     `sys_user_permission_set` grants whose `reason` is exactly the
 *     provider's projection marker (`ssoGroupProjectionReason`) are removed,
 *     never a grant by permission-set name, so a grant made by hand or by SCIM
 *     is never touched; then the live sessions that record neither how they
 *     were signed in nor a provider are ended too
 *     ({@link revokeUnmarkedSessions}, `sso-sign-in-renewal.ts`): any of them
 *     may have been opened through this provider by an earlier version, a
 *     rolling upgrade's old nodes included; then it suspends the access of
 *     every user the delete left with no other sign-in method, counted and
 *     named by id before the vendor wrote ({@link suspendStrandedUsers}):
 *     every session of the user ends, its API keys are revoked with reason
 *     {@link SSO_PROVIDER_DELETED_REVOKE_REASON} (its owner restores one after
 *     signing in again, or a platform administrator does), its calendar links
 *     are deleted for good (`sys_calendar_feed`; the owner makes new ones)
 *     unless it can still sign in with no linked account, by a texted code or
 *     an emailed link (`unlinked-sign-in.ts`), and
 *     the apps it authorized lose their grants, so the next connect asks
 *     again; its SCIM credentials and the OAuth applications it registered are
 *     left as they are, and so is everything of a user who keeps another sign-in method;
 *     then it adds the counts to the answer ({@link settleSsoProviderDelete}).
 *     The confirmation states that before anyone confirms
 *     ({@link ssoProviderDeleteSummary}).
 *   - **at every boot**, what a provider that no longer exists left behind is
 *     removed the same way ({@link sweepDeletedSsoProviderAccess}): a projected
 *     grant or a live session naming a provider with no row. That covers a
 *     provider deleted before the delete removed its grants, and a delete whose
 *     cleanup failed after the vendor had already deleted the provider.
 *
 * A delete the vendor refuses (`403` not the provider's manager, `404` no such
 * provider) runs no cleanup and gets no counts: the counts are only ever
 * handed to a caller the vendor admitted.
 *
 * ## One domain, one provider
 *
 * Sign-in routes an email address to a provider by its domain. Measured on the
 * then-installed `@better-auth/sso` 1.7.12 (`/sign-in/sso`), in two steps:
 *
 *   1. the provider whose whole stored `domain` value equals the address's
 *      domain (a plain equality read, so `eng.acme.com` alone, not
 *      `eng.acme.com, foo.com` and not `https://eng.acme.com`);
 *   2. else the first provider of an unordered `findMany` whose
 *      comma-separated list holds the domain or a parent of it
 *      (`domainMatches`: equal, or ends with `.` + entry). No sort is asked,
 *      so "first" is the store's row order, which no contract fixes.
 *
 * So a second provider would not be reached by address in two shapes, and
 * the before-hook refuses both on `/sso/register` (and on a domain edit on
 * `/sso/update-provider`) with `409 RESOURCE_CONFLICT` naming the holder
 * ({@link findSsoDomainClaim}). (An IdP-initiated SAML sign-in reaches a
 * provider through its own ACS URL, without address routing; the refusal is
 * about the address route.)
 *
 *   - **exact:** both list the same domain entry;
 *   - **parent:** one lists a subdomain (`eng.acme.com`) and the other its
 *     parent (`acme.com`), and the subdomain's provider does not win step 1,
 *     because its `domain` is a list or another spelling of the entry. Step 2
 *     then matches both, and the row order picks. This is judged in both
 *     registration orders: a parent added beside a listed subdomain is
 *     refused too, since the order the store answers in is not the order of
 *     registration.
 *
 * Accepted: a provider whose whole `domain` is exactly `eng.acme.com` beside
 * one for `acme.com`, either way round. Step 1 sends `eng.acme.com` to the
 * subdomain's provider, and the parent is routed its other subdomains. (A
 * deeper name such as `x.eng.acme.com` matches both lists at step 2; that is
 * the ruled-accepted configuration, left as it is.)
 *
 * Routing is not admission. With domain verification on, a provider creates
 * an account only for an address at a domain it lists and has verified,
 * compared exactly: a subdomain the provider is routed but does not list
 * itself gets no new account through it (`sso-account-at-proven-domain.ts`).
 *
 * Every entry is compared as one spelling: the bare lower-case ASCII host,
 * with an internationalised name in its punycode form (`bücher.de` and
 * `xn--bcher-kva.de` are one domain) and a trailing root dot dropped
 * (`acme.com.` is `acme.com`, as the vendor's own parse reads it). Every
 * provider row is read and parsed the same way; no raw substring of the
 * stored value narrows the read, since the stored spelling is whatever the
 * author typed.
 *
 * Not closed here: the check is a read before the vendor's insert, not one
 * atomic act with it, so two registers racing for one domain can both pass.
 * The store offers no constraint that holds the rule (a unique `domain`
 * column sees whole values, not entries, parents or spellings), and the
 * vendor's register runs in no transaction this adapter opens.
 */

import { domainToUnicode } from 'node:url';
import type { IDataEngine } from '@objectstack/core';
import { isMissingTableError, isObjectAbsentError } from '@objectstack/types';
import { CALENDAR_FEED_REVOKE_OBJECT } from './calendar-feed-revocation.js';
import { withSystemContext } from './objectql-adapter.js';
import { usersWithUnlinkedSignIn, type UnlinkedSignInWays } from './unlinked-sign-in.js';
import {
  IDP_GROUP_MAPPING_OBJECT,
  SSO_GROUP_PROJECTION_REASON_PREFIX,
  SSO_MAPPING_SOURCE_KIND,
  ssoGroupProjectionReason,
} from './scim-group-projection.js';
import { settleTogether } from './settle-together.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { SESSION_PROVIDER_RECORDED_FIELD, SESSION_SSO_PROVIDER_FIELD } from './sso-session-provider.js';
import { revokeSessionsAndApiKeys, SSO_PROVIDER_DELETED_REVOKE_REASON } from './forced-reset-revocation.js';

/** The better-auth endpoints whose bodies carry a provider's `domain`. */
export const SSO_PROVIDER_REGISTER_PATH = '/sso/register';
export const SSO_PROVIDER_UPDATE_PATH = '/sso/update-provider';

const ACCOUNT_OBJECT = 'sys_account';
const GRANT_OBJECT = 'sys_user_permission_set';
const SESSION_OBJECT = 'sys_session';

/**
 * The `sys_session.revoke_reason` of a session ended because the provider it
 * was signed in through was deleted, and the reason a delete records on the
 * sessions and API keys of a user it left with no other sign-in method
 * ({@link suspendStrandedUsers}). Declared beside the revocation that writes
 * it on keys (`forced-reset-revocation.ts`).
 */
export { SSO_PROVIDER_DELETED_REVOKE_REASON };

/**
 * The `sys_session.revoke_reason` of a session ended on a deployment that uses
 * single sign-on because it records neither how it was signed in nor a
 * provider (`sso-sign-in-renewal.ts`): its owner signs in once more.
 */
export const SSO_SIGN_IN_RENEWAL_REVOKE_REASON = 'sso_sign_in_renewal';

const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export function rowsOf(result: unknown): Record<string, unknown>[] {
  return Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
}

export function registered(engine: IDataEngine, object: string): boolean {
  const getSchema = (engine as unknown as { getSchema?: (name: string) => unknown }).getSchema;
  return typeof getSchema !== 'function' || Boolean(getSchema.call(engine, object));
}

// ── Domains ─────────────────────────────────────────────────────────────────

/**
 * One domain entry as a bare lower-case ASCII host: `https://Acme.com/x`,
 * `acme.com:443` and `acme.com.` are all `acme.com`, and `bücher.de` is
 * `xn--bcher-kva.de` (the URL parser's punycode form).
 */
function bareDomain(entry: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return '';
  let host: string;
  try {
    host = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname.toLowerCase();
  } catch {
    host = trimmed.toLowerCase();
  }
  return withoutTrailingDots(host);
}

/**
 * `host` without its trailing dots, found by one backward index scan and cut
 * by one `slice`. The value is request-controlled, so no pattern runs on it:
 * a trailing-run pattern such as `/\.+$/` backtracks from every start position
 * of a dot run that does not end the string (quadratic, `js/polynomial-redos`;
 * `register-sso-provider.ts` `bareHostname` is regex-free for the same input).
 */
function withoutTrailingDots(host: string): string {
  let end = host.length;
  while (end > 0 && host.charCodeAt(end - 1) === 0x2e) end -= 1;
  return end === host.length ? host : host.slice(0, end);
}

/**
 * The longest `domain` value a provider row holds: `sys_sso_provider.domain`
 * declares `maxLength: 255`, and the write seam refuses a longer value. A
 * request over it could never be saved, so it is refused before anything
 * parses it.
 */
export const SSO_DOMAIN_VALUE_MAX = 255;

/**
 * The longest one entry may be: a host name is at most 253 characters
 * (RFC 1035's 255-octet wire form, less its leading length octet and the root
 * label's), not counting one trailing root dot. An entry is measured as typed,
 * trimmed, so a scheme or a path around a host counts toward it.
 */
export const SSO_DOMAIN_ENTRY_MAX = 253;

/** The refusal of a `domain` too long to be a list of hosts; thrown as better-auth's `APIError`. */
export interface SsoDomainTooLongRefusal {
  status: 'BAD_REQUEST';
  code: 'VALIDATION_FAILED';
  message: string;
  field: 'domain';
  /** The `VALIDATION_FAILED` per-field detail plugin-auth's other length refusals carry. */
  fields: [{ field: 'domain'; code: 'max_length'; message: string }];
}

function tooLong(message: string): SsoDomainTooLongRefusal {
  return { status: 'BAD_REQUEST', code: 'VALIDATION_FAILED', field: 'domain', message, fields: [{ field: 'domain', code: 'max_length', message }] };
}

/**
 * The refusal for a requested `domain` value longer than a provider row holds
 * ({@link SSO_DOMAIN_VALUE_MAX}) or with an entry longer than a host name
 * ({@link SSO_DOMAIN_ENTRY_MAX}), or `undefined`. It reads lengths only: the
 * whole value's first, so no entry is cut out of a value over the bound, and
 * nothing is parsed as a host. Asked before {@link providerDomains}.
 */
export function ssoDomainTooLong(domain: unknown): SsoDomainTooLongRefusal | undefined {
  if (typeof domain !== 'string') return undefined;
  if (domain.length > SSO_DOMAIN_VALUE_MAX) {
    return tooLong(
      `The SSO provider domain is ${domain.length} characters long; a provider's domain holds at most `
        + `${SSO_DOMAIN_VALUE_MAX} (its comma-separated email domains together). Nothing was saved.`,
    );
  }
  for (const entry of domain.split(',')) {
    const trimmed = entry.trim();
    const length = trimmed.endsWith('.') ? trimmed.length - 1 : trimmed.length;
    if (length > SSO_DOMAIN_ENTRY_MAX) {
      return tooLong(
        `An SSO provider domain entry is ${length} characters long; an email domain is a host name of at most `
          + `${SSO_DOMAIN_ENTRY_MAX} characters. Nothing was saved.`,
      );
    }
  }
  return undefined;
}

/**
 * The email domains a provider's `domain` value serves: its comma-separated
 * entries, each as a bare lower-case ASCII host, blanks dropped, each once.
 */
export function providerDomains(domain: unknown): string[] {
  if (typeof domain !== 'string') return [];
  return [...new Set(domain.split(',').map(bareDomain).filter(Boolean))];
}

/**
 * Whether a provider whose stored `domain` is `value` wins the vendor's exact
 * step for `entry` (step 1 in the module comment): only when the whole value
 * is that entry, spelled as the bare lower-case ASCII host. Compared as the
 * vendor's step 1 compares, by plain equality on the value as stored: the
 * vendor stores `domain` as typed, so `' eng.acme.com '` does not win it.
 */
function winsExactStep(value: unknown, entry: string): boolean {
  return typeof value === 'string' && value === entry;
}

/** `child` is a proper subdomain of `parent`: the vendor's "ends with `.` + entry". */
function isSubdomainOf(child: string, parent: string): boolean {
  return child.endsWith(`.${parent}`);
}

/**
 * A domain another provider already serves.
 *
 *   - `exact`: the holder lists `domain` itself.
 *   - `parent`: the request lists `domain` but does not win the exact step
 *     for it, and the holder lists its parent `entry`.
 *   - `child`: the holder lists `domain` but does not win the exact step for
 *     it, and the request lists its parent `entry`.
 */
export interface SsoDomainClaim {
  providerId: string;
  domain: string;
  kind: 'exact' | 'parent' | 'child';
  /** The parent entry that matches `domain` as well (`parent`, `child`). */
  entry?: string;
}

/**
 * The first provider other than `exceptProviderId` whose `domain` collides
 * with the requested `domain` value, or `undefined`; an exact collision is
 * found before a parent one. Every provider row is read and compared on its
 * parsed entries ({@link providerDomains}). A raw substring of the stored
 * value cannot narrow the read: the stored spelling (Unicode or punycode, a
 * URL, a parent) need not contain the requested one.
 */
export async function findSsoDomainClaim(
  engine: IDataEngine,
  domain: unknown,
  exceptProviderId?: string,
): Promise<SsoDomainClaim | undefined> {
  const requested = providerDomains(domain);
  if (requested.length === 0) return undefined;
  const reader: IDataEngine = withSystemContext(engine);
  const others = rowsOf(await reader.find(SSO_PROVIDER_OBJECT, { fields: ['provider_id', 'domain'] } as never))
    .map((row) => ({ providerId: text(row.provider_id), value: row.domain, entries: providerDomains(row.domain) }))
    .filter((row) => row.providerId && row.providerId !== exceptProviderId);

  for (const wanted of requested) {
    const holder = others.find((row) => row.entries.includes(wanted));
    if (holder) return { providerId: holder.providerId, domain: wanted, kind: 'exact' };
  }
  for (const wanted of requested) {
    for (const row of others) {
      const parent = winsExactStep(domain, wanted) ? undefined : row.entries.find((held) => isSubdomainOf(wanted, held));
      if (parent) return { providerId: row.providerId, domain: wanted, kind: 'parent', entry: parent };
      const child = row.entries.find((held) => isSubdomainOf(held, wanted) && !winsExactStep(row.value, held));
      if (child) return { providerId: row.providerId, domain: child, kind: 'child', entry: wanted };
    }
  }
  return undefined;
}

/** `'xn--bcher-kva.de' (bücher.de)`: the compared ASCII form, and the Unicode one when it differs. */
function spelled(domain: string): string {
  const unicode = domainToUnicode(domain);
  return unicode && unicode !== domain ? `'${domain}' (${unicode})` : `'${domain}'`;
}

/** The refusal of a register or a domain edit onto a domain another provider serves; thrown as better-auth's `APIError`. */
export interface SsoDomainClaimedRefusal {
  status: 'CONFLICT';
  code: 'RESOURCE_CONFLICT';
  message: string;
  field: 'domain';
  /** The provider that serves the domain; named only to a caller who may read every provider. */
  heldBy?: string;
}

/**
 * The sentence that says why `claim` collides, and what to do instead. Without
 * `nameHolder` it names only what the request itself holds: the requested
 * entry, or (`parent`) a parent of it, which the caller's own domain spells.
 * A `child` claim's domain is the other provider's listed subdomain, which the
 * request does not hold, so it is not named then.
 */
function claimSentence(claim: SsoDomainClaim, holder: string, nameHolder: boolean): string {
  const domain = spelled(claim.domain);
  if (claim.kind === 'child' && !nameHolder) {
    const parent = spelled(claim.entry ?? '');
    return `A subdomain of the email domain ${parent} is served by ${holder} as one entry of a list, or in another spelling than its whole domain. Adding ${parent} `
      + 'here would leave both providers matching that subdomain, with the store row order picking one, so it would '
      + `not be reliably reached by address. Leave ${parent} off this provider, or ask a platform administrator to give `
      + 'that subdomain a provider whose only domain entry it is.';
  }
  if (claim.kind === 'parent') {
    return `The email domain ${domain} is already served by ${holder} through its entry '${claim.entry}'. `
      + `Sign-in sends ${domain} to its own provider first only when that provider's whole domain is exactly ${domain}; `
      + 'as one entry of a list, or in another spelling, both providers match it and the store row order picks one, '
      + `so this provider would not be reliably reached by address. Register ${domain} as a provider's only domain `
      + `entry, or edit '${claim.entry}' off the provider that serves it.`;
  }
  if (claim.kind === 'child') {
    return `The email domain ${domain} is served by ${holder} as one entry of a list, or in another spelling than its whole domain. Adding its parent '${claim.entry}' `
      + `here would leave both providers matching ${domain}, with the store row order picking one, so ${domain} `
      + `would not be reliably reached by address. Give ${domain} a provider whose only domain entry it is, or leave `
      + `'${claim.entry}' off this provider.`;
  }
  return `The email domain ${domain} is already served by ${holder}. Sign-in routes an address to one provider `
    + `by its domain, so a second provider for ${domain} would not be reached by address. `
    + `Register it under its own domain entry (a subdomain such as 'sso.${claim.domain}' is accepted as a provider's only entry), `
    + `edit ${domain} off the provider that serves it, or delete that provider first.`;
}

/**
 * The located `409` for `claim`. `nameHolder` is false for a caller who is not
 * a platform administrator: such a caller learns only that a domain the
 * request names (or a subdomain of it) is served, which `/sign-in/sso` already
 * answers anyone for a name they supply, and not by which row, nor which
 * subdomain another provider lists.
 */
export function ssoDomainClaimedRefusal(claim: SsoDomainClaim, nameHolder: boolean): SsoDomainClaimedRefusal {
  const holder = nameHolder ? `SSO provider '${claim.providerId}'` : 'another SSO provider';
  return {
    status: 'CONFLICT',
    code: 'RESOURCE_CONFLICT',
    field: 'domain',
    message: claimSentence(claim, holder, nameHolder),
    ...(nameHolder ? { heldBy: claim.providerId } : {}),
  };
}

// ── Deleting a provider ─────────────────────────────────────────────────────

/** What deleting one provider removes, counted before the vendor writes anything. */
export interface SsoProviderDeleteImpact {
  providerId: string;
  /** Users with an account linked through the provider: the vendor's delete unlinks each one. */
  linkedUsers: number;
  /** Of those, the users with no other sign-in method linked: no password and no other provider account. */
  usersWithoutOtherSignIn: number;
  /**
   * The API keys of those users that are not revoked: the delete suspends
   * each ({@link suspendStrandedUsers}); its owner restores it after signing
   * in again, or a platform administrator does.
   */
  apiKeysSuspended: number;
  /**
   * The calendar links, in every organization, of those of these users who
   * cannot sign in by a texted code or an emailed link either
   * (`unlinked-sign-in.ts`): the delete deletes each one, and unlike a key it
   * cannot be restored.
   */
  calendarLinksDeleted: number;
  /** The apps those users authorized (stored OAuth consents): the delete ends each, and the next connect asks again. */
  authorizedAppsSuspended: number;
  /** The provider's `sys_idp_group_mapping` rows. */
  groupMappings: number;
  /** The grants the provider's sign-ins projected (`reason` = its projection marker). */
  projectedGrants: number;
}

/** {@link SsoProviderDeleteImpact} and the users it counts in `usersWithoutOtherSignIn`, by id: what the delete stages. */
export interface SsoProviderDeleteCount {
  impact: SsoProviderDeleteImpact;
  /** The users the delete leaves with no sign-in method; never part of an answer. */
  strandedUserIds: string[];
}

const API_KEY_OBJECT = 'sys_api_key';
const OAUTH_CONSENT_OBJECT = 'sys_oauth_consent';

/** How many ids one `$in` read names: below SQLite's legacy 999-parameter bind limit. */
const ID_READ_CHUNK = 500;

/** How many rows of `object` match `where` for one of `ids` (column `column`), read in chunks of ids. */
async function countFor(
  reader: IDataEngine,
  engine: IDataEngine,
  object: string,
  column: string,
  ids: string[],
  where: Record<string, unknown> = {},
): Promise<number> {
  if (ids.length === 0 || !registered(engine, object)) return 0;
  let total = 0;
  for (let start = 0; start < ids.length; start += ID_READ_CHUNK) {
    const chunk = ids.slice(start, start + ID_READ_CHUNK);
    const query = { where: { ...where, [column]: { $in: chunk } } };
    const counter = (reader as unknown as { count?: (o: string, q: unknown) => Promise<unknown> }).count;
    const counted = typeof counter === 'function' ? await counter.call(reader, object, query) : undefined;
    total += typeof counted === 'number'
      ? counted
      : rowsOf(await reader.find(object, { ...query, fields: ['id'] } as never)).length;
  }
  return total;
}

/**
 * How many calendar links `ids` own. A database that never created the table
 * holds none, as `calendar-feed-revocation.ts` reads it, so a deployment without
 * the feed can still delete a provider; any other failed read throws.
 */
async function countCalendarLinks(reader: IDataEngine, engine: IDataEngine, ids: string[]): Promise<number> {
  try {
    return await countFor(reader, engine, CALENDAR_FEED_REVOKE_OBJECT, 'user_id', ids);
  } catch (error) {
    if (isObjectAbsentError(error, CALENDAR_FEED_REVOKE_OBJECT) || isMissingTableError(error, CALENDAR_FEED_REVOKE_OBJECT)) return 0;
    throw error;
  }
}

/** A count of a provider delete that could not be read; `what` names it, for the refusal. */
class SsoProviderDeleteUncounted extends Error {
  constructor(readonly what: string, cause: unknown) {
    super(`${what} could not be counted: ${(cause as Error)?.message ?? String(cause)}`);
  }
}

/** Run one count, naming `what` it counts when it fails. */
async function counting<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new SsoProviderDeleteUncounted(what, error);
  }
}

/**
 * Count what deleting `providerId` removes, and name the users it leaves with
 * no sign-in method. `ways` is what the deployment serves a user with no
 * linked account: a user who can use one keeps its calendar links, which are
 * not counted, as {@link suspendStrandedUsers} does not delete them. Throws
 * when a read fails, naming the count that failed
 * ({@link SsoProviderDeleteUncounted}): the caller decides what an unreadable
 * count means.
 */
export async function countSsoProviderDelete(
  engine: IDataEngine,
  providerId: string,
  ways: UnlinkedSignInWays,
): Promise<SsoProviderDeleteCount> {
  const reader: IDataEngine = withSystemContext(engine);
  const linked = new Set<string>();
  const withOther = new Set<string>();
  await counting('the users linked to it', async () => {
    if (!registered(engine, ACCOUNT_OBJECT)) return;
    for (const row of rowsOf(await reader.find(ACCOUNT_OBJECT, { where: { provider_id: providerId }, fields: ['user_id'] } as never))) {
      const userId = text(row.user_id);
      if (userId) linked.add(userId);
    }
    if (linked.size === 0) return;
    const accounts = rowsOf(
      await reader.find(ACCOUNT_OBJECT, { where: { user_id: { $in: [...linked] } }, fields: ['user_id', 'provider_id'] } as never),
    );
    for (const row of accounts) {
      if (text(row.provider_id) !== providerId) withOther.add(text(row.user_id));
    }
  });
  const strandedUserIds = [...linked].filter((id) => !withOther.has(id));
  const groupMappings = await counting('its IdP group mappings', async () => (registered(engine, IDP_GROUP_MAPPING_OBJECT)
    ? rowsOf(
      await reader.find(IDP_GROUP_MAPPING_OBJECT, { where: { source_kind: SSO_MAPPING_SOURCE_KIND, source_id: providerId }, fields: ['id'] } as never),
    ).length
    : 0));
  const projectedGrants = await counting('the permission-set grants it gave', async () => (registered(engine, GRANT_OBJECT)
    ? rowsOf(await reader.find(GRANT_OBJECT, { where: { reason: ssoGroupProjectionReason(providerId) }, fields: ['id'] } as never)).length
    : 0));
  const apiKeysSuspended = await counting('the API keys of the users linked to it', () =>
    countFor(reader, engine, API_KEY_OBJECT, 'user_id', strandedUserIds, { $or: [{ revoked: false }, { revoked: null }] }));
  const calendarLinksDeleted = await counting('the calendar links of the users linked to it', async () => {
    const able = await usersWithUnlinkedSignIn(reader, strandedUserIds, ways);
    return countCalendarLinks(reader, engine, strandedUserIds.filter((id) => !able.has(id)));
  });
  const authorizedAppsSuspended = await counting('the authorized apps of the users linked to it', () =>
    countFor(reader, engine, OAUTH_CONSENT_OBJECT, 'user_id', strandedUserIds));
  return {
    impact: {
      providerId,
      linkedUsers: linked.size,
      usersWithoutOtherSignIn: strandedUserIds.length,
      apiKeysSuspended,
      calendarLinksDeleted,
      authorizedAppsSuspended,
      groupMappings,
      projectedGrants,
    },
    strandedUserIds,
  };
}

/** Count what deleting `providerId` removes ({@link countSsoProviderDelete}, without the users' ids). Throws when a read fails. */
export async function readSsoProviderDeleteImpact(
  engine: IDataEngine,
  providerId: string,
  ways: UnlinkedSignInWays,
): Promise<SsoProviderDeleteImpact> {
  return (await countSsoProviderDelete(engine, providerId, ways)).impact;
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The unlink half of the sentence: how many users, and how many of them have no other sign-in method linked. */
function unlinkSentence(impact: SsoProviderDeleteImpact, done: boolean): string {
  const head = `Deleting SSO provider '${impact.providerId}' ${done ? 'unlinked' : 'unlinks'} ${plural(impact.linkedUsers, 'user')} from it`;
  if (impact.linkedUsers === 0) return `${head}.`;
  const n = impact.usersWithoutOtherSignIn;
  return `${head}; ${n} of them ${done ? 'had' : n === 1 ? 'has' : 'have'} no other sign-in method linked (no password, no other provider).`;
}

/**
 * What the confirmation says before a delete about the access it ends: the
 * sessions signed in through the provider, the deleting administrator's own
 * included, and the sessions that record no sign-in; then, for the users left
 * with no sign-in method, every session, the keys suspended, the calendar
 * links deleted for good and the apps whose access ends; and what is left.
 */
function accessSentence(impact: SsoProviderDeleteImpact): string {
  const sessions = 'Every live session signed in through it ends, your own included if you signed in through it, '
    + 'as does every live session that records no sign-in provider.';
  if (impact.usersWithoutOtherSignIn === 0) return sessions;
  const one = impact.usersWithoutOtherSignIn === 1;
  const keys = impact.apiKeysSuspended === 1
    ? '1 API key is suspended (its owner restores it after signing in again, or a platform administrator does)'
    : `${plural(impact.apiKeysSuspended, 'API key')} are suspended (their owners restore them after signing in again, or a `
      + 'platform administrator does)';
  const links = impact.calendarLinksDeleted === 1
    ? '1 calendar link is deleted and cannot be restored (its owner makes a new one after signing in again)'
    : `${plural(impact.calendarLinksDeleted, 'calendar link')} are deleted and cannot be restored (their owners make new `
      + 'ones after signing in again)';
  return `${sessions} For ${one ? 'that user' : 'those users'}, every session ends, ${keys}, ${links}, and the access of `
    + `${plural(impact.authorizedAppsSuspended, 'authorized app')} ends (the next connect asks again). The SCIM credentials `
    + `and OAuth applications ${one ? 'that user' : 'they'} registered are left as they are.`;
}

/** One English sentence naming what a delete removes (or removed); the counts themselves ride beside it. */
export function ssoProviderDeleteSummary(impact: SsoProviderDeleteImpact, done: boolean): string {
  const removes = `${unlinkSentence(impact, done)} ${done ? 'It removed' : 'It also removes'} ${plural(impact.groupMappings, 'IdP group mapping')} `
    + `and the ${plural(impact.projectedGrants, 'permission-set grant')} they gave.`;
  return done ? removes : `${removes} ${accessSentence(impact)}`;
}

/**
 * The sessions half of a delete's answer: how many live sessions signed in
 * through the provider it ended, and, when there were any, how many that
 * record no sign-in.
 */
function sessionsSentence(revoked: number, unmarked: number): string {
  const head = `It ended ${plural(revoked, 'live session')} signed in through it`;
  return unmarked > 0
    ? `${head}, and ${plural(unmarked, 'live session')} that recorded no sign-in provider (opened by an earlier version, or a single sign-on whose provider was never recorded).`
    : `${head}.`;
}

/** The suspension half of a delete's answer ({@link suspendStrandedUsers}). */
function suspensionSentence(suspended: StrandedUsersSuspended): string {
  if (suspended.users === 0) return '';
  return ` For the ${plural(suspended.users, 'user')} left with no sign-in method, it ended ${plural(suspended.sessions, 'session')}, `
    + `suspended ${plural(suspended.apiKeys, 'API key')} (restored by the owner after signing in again, or by a platform `
    + `administrator), deleted ${plural(suspended.calendarLinks, 'calendar link')} (not restorable) and ended the access of ${plural(suspended.authorizedApps, 'authorized app')}.`;
}

/** Where the before-hook leaves the count for the after-hook, on the request's better-auth context. */
export const SSO_PROVIDER_DELETE_IMPACT_STASH = '__osSsoProviderDeleteImpact';

/** The `503` a delete gets when its count cannot be read; thrown as better-auth's `APIError`. */
export interface SsoProviderDeleteImpactUnreadable {
  status: 'SERVICE_UNAVAILABLE';
  code: 'SERVICE_UNAVAILABLE';
  message: string;
}

/**
 * The before-hook half: count what deleting `providerId` removes, and the
 * users it leaves with no sign-in method, and leave both on `ctx.context` for
 * {@link settleSsoProviderDelete}. With no data engine
 * there is nothing to count and nothing to clean, and nothing is staged. A
 * failed read is answered with the refusal to throw, naming the count that
 * failed: the delete is not run.
 */
export async function stageSsoProviderDeleteImpact(
  ctx: any,
  engine: IDataEngine | undefined,
  providerId: string,
  ways: UnlinkedSignInWays,
): Promise<SsoProviderDeleteImpactUnreadable | undefined> {
  if (!engine || !ctx?.context) return undefined;
  try {
    ctx.context[SSO_PROVIDER_DELETE_IMPACT_STASH] = await countSsoProviderDelete(engine, providerId, ways);
    return undefined;
  } catch (error) {
    const what = error instanceof SsoProviderDeleteUncounted ? error.what : 'what it removes';
    return {
      status: 'SERVICE_UNAVAILABLE',
      code: 'SERVICE_UNAVAILABLE',
      message:
        `SSO provider '${providerId}' was not deleted: ${what} could not be counted, and a delete `
        + 'cannot be undone. Nothing was changed; try again.',
    };
  }
}

/** What the after-hook removed. */
export interface SsoProviderDependentsRemoved {
  /** Live sessions signed in through the provider, revoked. */
  revokedSessions: number;
  /** Live sessions that record neither how they were signed in nor a provider, revoked ({@link revokeUnmarkedSessions}). */
  revokedUnmarkedSessions: number;
  removedGroupMappings: number;
  removedGrants: number;
}

/**
 * A write that reports the rows it matched as a number; one that reports none is read as `fallback`.
 * The id set is always spelled `$in`, even for one row: a scalar `where.id` is a by-id write, which
 * throws when another writer removed the row first, where a predicate write simply matches nothing.
 */
const countOf = (result: unknown, fallback: number): number => (typeof result === 'number' ? result : fallback);

/**
 * Most rows one read pages in and one write touches. Below the engine's ceiling on
 * rows a single predicate write may run per-row hooks over (`MAX_BULK_PER_ROW_HOOK_ROWS`,
 * 10,000; a served deployment binds per-row hooks on every object), which refuses the
 * whole write above it, and below SQLite's legacy 999-parameter bind limit for the id
 * set. Any count is ended by paging, never by one write.
 */
export const SSO_PROVIDER_WRITE_BATCH = 500;

/**
 * Read `object` in pages of {@link SSO_PROVIDER_WRITE_BATCH} rows matching `where`,
 * ordered by id and resumed after the last id read, handing each page to `each`
 * before reading the next. A row the page's own write removed or revoked does not
 * stall the walk: the cursor, not the filter, moves it on.
 */
export async function eachPage(
  reader: IDataEngine,
  object: string,
  where: Record<string, unknown>,
  fields: string[],
  each: (page: Record<string, unknown>[]) => Promise<void>,
): Promise<void> {
  let after: string | undefined;
  for (;;) {
    const page = rowsOf(
      await reader.find(object, {
        where: after === undefined ? where : { ...where, id: { $gt: after } },
        fields,
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: SSO_PROVIDER_WRITE_BATCH,
      } as never),
    );
    if (page.length === 0) return;
    await each(page);
    if (page.length < SSO_PROVIDER_WRITE_BATCH) return;
    after = text(page[page.length - 1]!.id);
  }
}

/** A session row a request could still authenticate with: not revoked, not past its expiry. */
export function isLiveSession(row: Record<string, unknown>, now: number): boolean {
  if (row.revoked_at) return false;
  const expires = row.expires_at;
  if (expires && new Date(expires as string | number | Date).getTime() <= now) return false;
  return true;
}

const SESSION_ROW_FIELDS = ['id', 'expires_at', 'revoked_at', SESSION_SSO_PROVIDER_FIELD];

/**
 * Revoke the live ones of `sessions` (not revoked, not past their expiry) in
 * one predicate write, in the shape every other revocation writes
 * (`expires_at` a second in the past, `revoked_at`, `revoke_reason`), which
 * `session-tombstone.ts` hides from better-auth's session reads. The write
 * matches only rows still unrevoked, so a session another writer revoked first
 * (a second sweep on another node) is not matched and keeps its own reason.
 * `reason` is the `revoke_reason` written: a deleted provider's by default.
 * Answers how many rows the write matched. Throws when the write fails.
 */
export async function revokeSessions(
  engine: IDataEngine,
  sessions: Record<string, unknown>[],
  now: number,
  reason: string = SSO_PROVIDER_DELETED_REVOKE_REASON,
): Promise<number> {
  const ids = [...new Set(sessions.filter((row) => isLiveSession(row, now)).map((row) => text(row.id)).filter(Boolean))];
  if (ids.length === 0) return 0;
  const result: unknown = await withSystemContext(engine).update(
    SESSION_OBJECT,
    { expires_at: new Date(now - 1000), revoked_at: new Date(now), revoke_reason: reason },
    { where: { id: { $in: ids }, revoked_at: null }, multi: true, context: { isSystem: true } },
  );
  return countOf(result, ids.length);
}

/**
 * The live-session filters of a session that records neither how it was
 * signed in nor a provider: no `sso_provider_id`, and the marker
 * (`sso-session-provider.ts`, "The marker") unset or `false`. Two filters,
 * not one: a `$ne: true` leaves out the unset rows on a SQL store.
 */
const UNMARKED_SESSION_FILTERS: ReadonlyArray<Record<string, unknown>> = [
  { [SESSION_SSO_PROVIDER_FIELD]: { $null: true }, [SESSION_PROVIDER_RECORDED_FIELD]: { $null: true }, revoked_at: { $null: true } },
  { [SESSION_SSO_PROVIDER_FIELD]: { $null: true }, [SESSION_PROVIDER_RECORDED_FIELD]: false, revoked_at: { $null: true } },
];

/**
 * End every live session that records neither how it was signed in nor a
 * provider, whoever owns it, with `revoke_reason`
 * {@link SSO_SIGN_IN_RENEWAL_REVOKE_REASON}; read and written in pages. The
 * marker is filtered on under the system context only (it is `internal`).
 * Answers how many rows the writes matched, 0 when the session object is not
 * registered. Throws on a failed read or write. The caller decides that the
 * deployment uses single sign-on.
 */
export async function revokeUnmarkedSessions(engine: IDataEngine, now: number = Date.now()): Promise<number> {
  if (!registered(engine, SESSION_OBJECT)) return 0;
  const reader: IDataEngine = withSystemContext(engine);
  let revoked = 0;
  for (const where of UNMARKED_SESSION_FILTERS) {
    await eachPage(reader, SESSION_OBJECT, where, ['id', 'expires_at', 'revoked_at'], async (page) => {
      revoked += await revokeSessions(engine, page, now, SSO_SIGN_IN_RENEWAL_REVOKE_REASON);
    });
  }
  return revoked;
}

/**
 * Delete `grants` by predicate, one write per organization with that
 * organization as the write's tenant, as the sign-in that projected them wrote
 * them. A row another writer removed first (a second sweep on another node) is
 * simply not matched. Answers how many rows the writes matched. Throws when a
 * write fails.
 */
async function deleteGrants(engine: IDataEngine, grants: Record<string, unknown>[]): Promise<number> {
  const byTenant = new Map<string, string[]>();
  for (const grant of grants) {
    const id = text(grant.id);
    if (!id) continue;
    const tenant = text(grant.organization_id);
    byTenant.set(tenant, [...(byTenant.get(tenant) ?? []), id]);
  }
  const writer: IDataEngine = withSystemContext(engine);
  let removed = 0;
  for (const [tenant, ids] of byTenant) {
    const result: unknown = await writer.delete(GRANT_OBJECT, {
      where: { id: { $in: ids } },
      multi: true,
      context: { isSystem: true, tenantId: tenant || undefined },
    });
    removed += countOf(result, ids.length);
  }
  return removed;
}

/**
 * End the sessions a deleted provider's sign-ins opened and remove what it leaves behind:
 * first the live sessions signed in through it are revoked, then its group
 * mapping rows and the grants whose `reason` is exactly its projection marker
 * are deleted, then the live sessions that record neither how they were signed
 * in nor a provider are revoked ({@link revokeUnmarkedSessions}), last so a
 * failure there leaves nothing of the rest undone. Throws on the first failed
 * write.
 */
export async function removeSsoProviderDependents(
  engine: IDataEngine,
  providerId: string,
  now: number = Date.now(),
): Promise<SsoProviderDependentsRemoved> {
  const reader: IDataEngine = withSystemContext(engine);
  const writer: IDataEngine = withSystemContext(engine);
  let revokedSessions = 0;
  if (registered(engine, SESSION_OBJECT)) {
    await eachPage(reader, SESSION_OBJECT, { [SESSION_SSO_PROVIDER_FIELD]: providerId, revoked_at: null }, SESSION_ROW_FIELDS, async (page) => {
      revokedSessions += await revokeSessions(engine, page, now);
    });
  }
  let removedGrants = 0;
  if (registered(engine, GRANT_OBJECT)) {
    await eachPage(reader, GRANT_OBJECT, { reason: ssoGroupProjectionReason(providerId) }, ['id', 'organization_id'], async (page) => {
      removedGrants += await deleteGrants(engine, page);
    });
  }
  let removedGroupMappings = 0;
  if (registered(engine, IDP_GROUP_MAPPING_OBJECT)) {
    const mappings = rowsOf(
      await reader.find(IDP_GROUP_MAPPING_OBJECT, { where: { source_kind: SSO_MAPPING_SOURCE_KIND, source_id: providerId }, fields: ['id'] } as never),
    );
    for (const mapping of mappings) {
      await writer.delete(IDP_GROUP_MAPPING_OBJECT, { where: { id: text(mapping.id) } });
      removedGroupMappings++;
    }
  }
  const revokedUnmarkedSessions = await revokeUnmarkedSessions(engine, now);
  return { revokedSessions, revokedUnmarkedSessions, removedGroupMappings, removedGrants };
}

/** What {@link suspendStrandedUsers} ended. */
export interface StrandedUsersSuspended {
  /** Users whose access was suspended: left with no sign-in method when the delete ran. */
  users: number;
  /** Their sessions ended: their own, and those they opened acting as another account. */
  sessions: number;
  /** Their API keys revoked, with reason {@link SSO_PROVIDER_DELETED_REVOKE_REASON}. */
  apiKeys: number;
  /** Their calendar links deleted, in every organization; none can be restored. */
  calendarLinks: number;
  /** The apps they authorized whose consent was deleted (their refresh tokens and stored access tokens with them). */
  authorizedApps: number;
  /** The users whose suspension did not complete: what was not ended still works. */
  incomplete: string[];
}

/**
 * Suspend the access of each user a provider delete left with no sign-in
 * method (`userIds`, staged by {@link countSsoProviderDelete} before the
 * vendor unlinked them): its API keys are revoked with reason
 * {@link SSO_PROVIDER_DELETED_REVOKE_REASON} (restored by the owner once
 * signed in again, or by a platform administrator: `api-key-restore-guard.ts`),
 * its OAuth grants are ended (consents, refresh tokens and stored access
 * tokens, so the next connect authorizes again), its calendar links are
 * deleted for good unless it can still sign in by one of `ways`
 * (`unlinked-sign-in.ts`, asked again here as the count asked it), and every session of it is ended, through the forced reset's own revocation
 * (`forced-reset-revocation.ts`, `accessOnly`). Its linked sign-in accounts,
 * the OAuth applications it registered and the SCIM credentials it minted are
 * left as they are.
 *
 * A user who holds a sign-in account again by now (a password set, a
 * provider linked since the count) is left untouched: the suspension is for a
 * user with no way to sign in. An account of the deleted provider
 * (`providerId`) is not such a way, whether or not its unlink landed. Never throws: a user whose suspension did not
 * complete is named in `incomplete`, and the read of its accounts failing
 * counts as incomplete too. So does a failed read of whether it can still sign
 * in: its links are kept then, since a deleted one could not be given back.
 */
export async function suspendStrandedUsers(
  engine: IDataEngine,
  providerId: string,
  userIds: readonly string[],
  ways: UnlinkedSignInWays,
): Promise<StrandedUsersSuspended> {
  const suspended: StrandedUsersSuspended = { users: 0, sessions: 0, apiKeys: 0, calendarLinks: 0, authorizedApps: 0, incomplete: [] };
  const reader: IDataEngine = withSystemContext(engine);
  for (const userId of new Set(userIds)) {
    try {
      // An account row of the deleted provider itself is no way in (its unlink
      // may not have landed): only another provider's, or a password, counts.
      const accounts = registered(engine, ACCOUNT_OBJECT)
        ? rowsOf(await reader.find(ACCOUNT_OBJECT, { where: { user_id: userId }, fields: ['id', 'provider_id'] } as never))
        : [];
      if (accounts.some((row) => text(row.provider_id) !== providerId)) continue;
    } catch {
      suspended.incomplete.push(userId);
      continue;
    }
    let keepCalendarLinks = true;
    let unread = false;
    try {
      keepCalendarLinks = (await usersWithUnlinkedSignIn(reader, [userId], ways)).has(userId);
    } catch {
      unread = true;
    }
    const outcome = await revokeSessionsAndApiKeys(engine as never, userId, {
      reason: SSO_PROVIDER_DELETED_REVOKE_REASON,
      accessOnly: true,
      keepCalendarLinks,
    });
    suspended.users += 1;
    suspended.sessions += outcome.sessions;
    suspended.apiKeys += outcome.apiKeys;
    suspended.calendarLinks += outcome.calendarLinks;
    suspended.authorizedApps += outcome.authorizedApps;
    if (!outcome.complete || unread) suspended.incomplete.push(userId);
  }
  return suspended;
}

/** The answer a successful delete carries under `data`. */
export interface SsoProviderDeleteAnswer {
  providerId: string;
  unlinkedUsers: number;
  usersWithoutOtherSignIn: number;
  /** Live sessions signed in through the provider, ended with it. */
  revokedSessions: number;
  removedGroupMappings: number;
  removedGrants: number;
  /** Users left with no sign-in method whose access the delete suspended ({@link suspendStrandedUsers}). */
  suspendedUsers: number;
  /** Their API keys, revoked with reason {@link SSO_PROVIDER_DELETED_REVOKE_REASON}. */
  suspendedApiKeys: number;
  /** Their calendar links, deleted; none can be restored. */
  deletedCalendarLinks: number;
  /** The apps they authorized whose access ended. */
  endedAuthorizedApps: number;
  /**
   * False when ending the sessions, removing the mappings and grants, or
   * suspending the access of a user left with no sign-in method failed: what
   * was not done is still there.
   */
  dependentsRemoved: boolean;
  message: string;
}

function isVendorError(returned: unknown): boolean {
  return returned instanceof Error || (Boolean(returned) && typeof returned === 'object' && 'statusCode' in (returned as object));
}

/**
 * The after-hook half, on `/sso/delete-provider` only: when the before-hook
 * staged a count and the vendor answered `{ success: true }`, remove the
 * provider's dependents and add `data` (the counts and one sentence) to that
 * answer, in place. A refused delete, or one nothing was staged for, is left
 * as the vendor answered it.
 *
 * Then the access of each user the delete left with no sign-in method is
 * suspended ({@link suspendStrandedUsers}), and the answer counts it.
 *
 * A failed removal is delivered in the answer (`dependentsRemoved: false`,
 * the sentence says what is left) and said once at `error`: the provider is
 * gone, its grants are not, and nothing else would show it. A suspension
 * that did not complete is delivered and said the same way.
 */
export async function settleSsoProviderDelete(
  ctx: any,
  engine: IDataEngine | undefined,
  ways: UnlinkedSignInWays,
  logError: (message: string) => void,
): Promise<void> {
  const staged = ctx?.context?.[SSO_PROVIDER_DELETE_IMPACT_STASH] as SsoProviderDeleteCount | undefined;
  if (ctx?.context) delete ctx.context[SSO_PROVIDER_DELETE_IMPACT_STASH];
  const impact = staged?.impact;
  if (!impact || !engine) return;
  const returned = ctx?.context?.returned;
  if (!returned || typeof returned !== 'object' || Array.isArray(returned) || isVendorError(returned)) return;
  if ((returned as { success?: unknown }).success !== true) return;

  let removed: SsoProviderDependentsRemoved = { revokedSessions: 0, revokedUnmarkedSessions: 0, removedGroupMappings: 0, removedGrants: 0 };
  let dependentsRemoved = true;
  let failure = '';
  try {
    removed = await removeSsoProviderDependents(engine, impact.providerId);
  } catch (error) {
    dependentsRemoved = false;
    failure = (error as Error)?.message ?? String(error);
    logError(
      `[auth] SSO provider '${impact.providerId}' was DELETED, but ending the sessions signed in through it and removing `
        + 'its IdP group mappings and the permission-set grants they projected FAILED; what was not done is still in place. '
        + 'Remedy: restart the server; its boot sweep ends the live sessions recording this provider, and those recording no '
        + 'sign-in, and removes the grants '
        + `whose reason is "${ssoGroupProjectionReason(impact.providerId)}". The sweep does NOT remove the provider's IdP group `
        + `mappings: delete each sys_idp_group_mapping row of source_id '${impact.providerId}' with `
        + 'POST /api/v1/auth/admin/scim/delete-group-mapping { "mappingId": "…" } (Setup: Delete Mapping on the row). '
        + `Cause: ${failure}`,
    );
  }
  // The users the delete left with no sign-in method: every session of theirs
  // ends, their keys are suspended, their calendar links are deleted (unless
  // they can still sign in with no linked account) and their apps' access
  // ends. Run whether or not the removal above landed: it is a separate way in.
  const suspended = await suspendStrandedUsers(engine, impact.providerId, staged.strandedUserIds, ways);
  if (suspended.incomplete.length > 0) {
    logError(
      `[auth] SSO provider '${impact.providerId}' was DELETED, but suspending the access of ${plural(suspended.incomplete.length, 'user')} `
        + 'it left with no sign-in method did NOT complete; what was not ended still works: their sessions, API keys, '
        + `calendar links or authorized apps. Users: ${suspended.incomplete.join(', ')}. Remedy: for each, revoke the live sys_session rows of `
        + 'the user, revoke its unrevoked sys_api_key rows, and withdraw the apps it authorized (sys_oauth_consent, '
        + 'sys_oauth_refresh_token, sys_oauth_access_token). Delete its sys_calendar_feed rows only if it has no way left to sign in: '
        + 'no phone number that can be texted a sign-in code and no address that can be mailed a sign-in link; a deleted link cannot '
        + 'be restored. Or force a password reset with revocation on (POST /api/v1/auth/admin/set-user-password), which ends all of '
        + 'these, calendar links included.',
    );
  }
  const suspendedAll = suspended.incomplete.length === 0;
  const done: SsoProviderDeleteImpact = {
    ...impact,
    groupMappings: removed.removedGroupMappings,
    projectedGrants: removed.removedGrants,
  };
  const head = dependentsRemoved
    ? `${ssoProviderDeleteSummary(done, true)} ${sessionsSentence(removed.revokedSessions, removed.revokedUnmarkedSessions)}`
    : `${unlinkSentence(impact, true)} The sessions signed in through it could NOT all be ended, or its `
      + `${plural(impact.groupMappings, 'IdP group mapping')} and ${plural(impact.projectedGrants, 'projected grant')} `
      + `could NOT be removed; what was not done is still in place: ${failure}`;
  const message = suspendedAll
    ? `${head}${suspensionSentence(suspended)}`
    : `${head}${suspensionSentence(suspended)} Suspending the access of ${plural(suspended.incomplete.length, 'user')} `
      + 'left with no sign-in method did NOT complete; what was not ended still works.';
  const data: SsoProviderDeleteAnswer = {
    providerId: impact.providerId,
    unlinkedUsers: impact.linkedUsers,
    usersWithoutOtherSignIn: impact.usersWithoutOtherSignIn,
    revokedSessions: removed.revokedSessions,
    removedGroupMappings: removed.removedGroupMappings,
    removedGrants: removed.removedGrants,
    suspendedUsers: suspended.users,
    suspendedApiKeys: suspended.apiKeys,
    deletedCalendarLinks: suspended.calendarLinks,
    endedAuthorizedApps: suspended.authorizedApps,
    dependentsRemoved: dependentsRemoved && suspendedAll,
    message,
  };
  (returned as Record<string, unknown>).data = data;
}

// ── What a provider that no longer exists left behind ──────────────────────

/** What one boot sweep removed. */
export interface SsoProviderAccessSwept {
  removedGrants: number;
  revokedSessions: number;
}

/** The logger the boot sweep reports through. */
export interface SsoProviderAccessSweepLogger {
  info?: (message: string, meta?: Record<string, unknown>) => void;
  /** The fallback when the host's sink carries no `error`: a failed sweep is never silent. */
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error?: (message: string) => void;
}

const SSO_GRANT_REASON_HEAD = `${SSO_GROUP_PROJECTION_REASON_PREFIX}: provider '`;

/** The provider a projected grant's `reason` names, when it is exactly a projection marker. */
function markerProvider(reason: unknown): string | undefined {
  if (typeof reason !== 'string' || !reason.startsWith(SSO_GRANT_REASON_HEAD) || !reason.endsWith("'")) return undefined;
  const providerId = reason.slice(SSO_GRANT_REASON_HEAD.length, -1);
  return providerId && ssoGroupProjectionReason(providerId) === reason ? providerId : undefined;
}

async function storedProviderIds(reader: IDataEngine): Promise<Set<string>> {
  return new Set(
    rowsOf(await reader.find(SSO_PROVIDER_OBJECT, { fields: ['provider_id'] } as never)).map((row) => text(row.provider_id)).filter(Boolean),
  );
}

/**
 * Remove what an SSO provider with no `sys_sso_provider` row left behind: the
 * grants whose `reason` is its projection marker, and the live sessions
 * signed in through it. Run once per boot ({@link reportSsoProviderAccessSweep}).
 *
 * A boot sweep and not a one-shot backfill: a provider row can go while its
 * dependents stay (a delete whose cleanup failed once the vendor had deleted
 * the provider, a row removed beneath the engine), and a sweep run once would
 * leave those for good.
 *
 * Candidates are read and written in pages ({@link SSO_PROVIDER_WRITE_BATCH}),
 * so any count is settled. The provider rows are read before the candidates
 * and again for each page; a candidate is removed only when neither read holds
 * its provider, so a provider registered while the sweep runs keeps what its
 * sign-ins write.
 * Answers `undefined`, removing nothing, when the provider object is not
 * registered: with nothing to read, no provider can be judged gone. Throws on
 * a failed read or write.
 */
export async function sweepDeletedSsoProviderAccess(
  engine: IDataEngine,
  now: number = Date.now(),
): Promise<SsoProviderAccessSwept | undefined> {
  if (!registered(engine, SSO_PROVIDER_OBJECT)) return undefined;
  const reader: IDataEngine = withSystemContext(engine);
  const before = await storedProviderIds(reader);
  // Re-read once per page: a provider registered while the sweep runs keeps its own.
  const goneNow = async () => {
    const after = await storedProviderIds(reader);
    return (providerId: string | undefined) => !!providerId && !before.has(providerId) && !after.has(providerId);
  };

  const sweepGrants = async (): Promise<number> => {
    let removedGrants = 0;
    if (!registered(engine, GRANT_OBJECT)) return removedGrants;
    const markers = [...before].map(ssoGroupProjectionReason);
    const where = { reason: { $startsWith: SSO_GRANT_REASON_HEAD, ...(markers.length > 0 ? { $nin: markers } : {}) } };
    await eachPage(reader, GRANT_OBJECT, where, ['id', 'organization_id', 'reason'], async (page) => {
      const gone = await goneNow();
      removedGrants += await deleteGrants(engine, page.filter((row) => gone(markerProvider(row.reason))));
    });
    return removedGrants;
  };
  const sweepSessions = async (): Promise<number> => {
    let revokedSessions = 0;
    if (!registered(engine, SESSION_OBJECT)) return revokedSessions;
    const where = {
      [SESSION_SSO_PROVIDER_FIELD]: { $null: false, ...(before.size > 0 ? { $nin: [...before] } : {}) },
      revoked_at: { $null: true },
    };
    await eachPage(reader, SESSION_OBJECT, where, SESSION_ROW_FIELDS, async (page) => {
      const gone = await goneNow();
      revokedSessions += await revokeSessions(engine, page.filter((row) => gone(text(row[SESSION_SSO_PROVIDER_FIELD]))), now);
    });
    return revokedSessions;
  };
  // Two tables, side by side: a start waits for this, and for both to end even when one fails.
  const [removedGrants, revokedSessions] = await settleTogether([sweepGrants(), sweepSessions()]);
  return { removedGrants, revokedSessions };
}

/**
 * The boot step: run {@link sweepDeletedSsoProviderAccess} once and say what
 * it removed, at `info`. Never throws into boot. A sweep that fails is said at
 * `error`: a provider that is gone still grants its permission sets or keeps
 * its sessions live, while nothing looks wrong.
 */
export async function reportSsoProviderAccessSweep(
  engine: IDataEngine | null | undefined,
  logger: SsoProviderAccessSweepLogger | undefined,
): Promise<SsoProviderAccessSwept | undefined> {
  if (!engine) return undefined;
  try {
    const swept = await sweepDeletedSsoProviderAccess(engine);
    if (swept && (swept.removedGrants > 0 || swept.revokedSessions > 0)) {
      logger?.info?.(
        `[auth] Removed what deleted SSO providers left behind: ${plural(swept.removedGrants, 'projected permission-set grant')} `
          + `and ${plural(swept.revokedSessions, 'live session')} of providers that no longer exist.`,
        { removedGrants: swept.removedGrants, revokedSessions: swept.revokedSessions },
      );
    }
    return swept;
  } catch (error) {
    const say = (message: string) => (logger?.error ? logger.error(message) : logger?.warn(message));
    say(
      '[auth] Removing what deleted SSO providers left behind FAILED at boot: a permission-set grant projected by a '
        + 'provider that no longer exists still gives its set, and a session signed in through one is still live. '
        + `Remedy: fix the cause and restart; or delete the sys_user_permission_set rows whose reason starts with "${SSO_GRANT_REASON_HEAD}" `
        + 'and names no provider in sys_sso_provider, and revoke the sys_session rows whose sso_provider_id names none. '
        + `Cause: ${(error as Error)?.message ?? String(error)}`,
    );
    return undefined;
  }
}
