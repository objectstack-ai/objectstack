// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `countryCode` of an `address` value is an ISO 3166-1 alpha-2 code.
 *
 * The address form writes it from the country list; an import, an API client,
 * a flow or a seed writes what it was given. `UK` or `fr` used to be stored,
 * and the refusal came later, on a field that copies the code and declares
 * `valueDomain: 'iso_3166_alpha2'`: a read-only field the writer never sent.
 *
 * Membership is the spec's one predicate, the one that field is judged by, so
 * the two never disagree. ⛔ Nothing is folded, trimmed or looked up: `fr` and
 * ` FR ` are refused here as they are there, and a country NAME belongs in
 * `country`.
 *
 * WRITTEN CODE ONLY. An update that leaves the address out never reaches this,
 * and one that sends the address back with the code the record already holds
 * changes another part: it is not refused for a code it did not write.
 */

import { isValueDomainMember } from '@objectstack/spec/shared';

/** The standard an address's `countryCode` is a member of. */
export const ADDRESS_COUNTRY_CODE_DOMAIN = 'iso_3166_alpha2' as const;

function countryCodeOf(address: unknown): unknown {
  return typeof address === 'object' && address !== null && !Array.isArray(address)
    ? (address as { countryCode?: unknown }).countryCode
    : undefined;
}

/**
 * The `countryCode` a write puts into an address and that is no such code, as
 * text for the message; `undefined` when there is nothing to refuse. No code
 * at all (absent, `null`, `''`) is not judged: every part is optional.
 *
 * @param stored the address the record holds, where the write is an update of
 *   one record the engine has read
 */
export function refusedCountryCode(def: { type?: string }, value: unknown, stored: unknown): string | undefined {
  if (def.type !== 'address') return undefined;
  const code = countryCodeOf(value);
  if (code === undefined || code === null || code === '') return undefined;
  if (typeof code === 'string' && isValueDomainMember(ADDRESS_COUNTRY_CODE_DOMAIN, code)) return undefined;
  if (code === countryCodeOf(stored)) return undefined;
  return typeof code === 'string' ? code : JSON.stringify(code);
}
