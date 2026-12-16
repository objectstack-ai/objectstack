// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { boundGrantPackages, permissionSetSwitchedOff, staleGrantBesideBoundGrant } from '@objectstack/core';
import { grantSetNameOf } from './grant-permission-set-name.js';

/**
 * [#41642] The window-active grant rows that CONFER their set, as the
 * resolver counts them (`resolveUserAuthzGrants` §6b): the catalog resolved
 * the row's set (`holderOf`, keyed by row, the holder it resolved to), its
 * column is not a stale one beside a grant bound to that holder
 * (`staleGrantBesideBoundGrant` over `allRows`, every stored row of the
 * user, its window open or not), and the set is not switched off at that
 * holder. Only these rows say when a direct grant ends: a row that confers
 * nothing never lengthens, or opens, the end the dialog shows.
 */
export function conferringGrantRows(
  activeRows: readonly any[],
  holderOf: ReadonlyMap<unknown, string | null>,
  allRows: readonly unknown[],
  disabled: Parameters<typeof permissionSetSwitchedOff>[0],
): any[] {
  const bound = boundGrantPackages(allRows);
  return activeRows.filter((g) => {
    if (!holderOf.has(g)) return false;
    const holder = holderOf.get(g) ?? null;
    if (staleGrantBesideBoundGrant(g, holder, bound)) return false;
    return !permissionSetSwitchedOff(disabled, holder, grantSetNameOf(g) as string);
  });
}

/**
 * A stored `valid_until` as epoch milliseconds, read as the ADR-0091 window
 * check reads it (`@objectstack/core` grant-validity): `undefined` for no
 * bound, `NaN` for a value that does not parse.
 */
function epochMsOf(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  return Number.NaN;
}

/**
 * [#41642] When each directly granted set's window closes, for the
 * `direct` source's `until` (ruling 「允许加只读字段」). The caller hands only
 * the window-ACTIVE rows that confer their set as the resolver counts them
 * (resolved by the catalog, not a stale column beside a bound grant, not
 * switched off); of those, only rows of the organization explained are read —
 * the resolver's organization rule, a row applying only where its
 * organization is the active one. Per set name: `null` when any such row is
 * open-ended, else the latest `valid_until`, sent as an ISO-8601 instant
 * whatever the store returned (string, `Date` or epoch number).
 *
 * Omitted rather than guessed: a name with a bound that does not parse
 * (unless another row of it is open-ended); every name when no organization
 * is active, since no stored grant applies then; and a set the resolver holds
 * as direct through no row of the explained organization — notably
 * `admin_full_access` conferred by the Default Organization's anchor row
 * while another organization is explained. Presentation only: the engine
 * reads this map only for a set the resolver's split names as direct.
 */
export function directGrantEnds(activeRows: readonly any[], tenantId: string | undefined): Record<string, string | null> {
  const ends: Record<string, number | null> = {};
  if (!tenantId) return {};
  const unreadable = new Set<string>();
  for (const g of activeRows) {
    const org = g?.organization_id ?? g?.organizationId;
    if (org == null || org === '' || String(org) !== tenantId) continue;
    const name = grantSetNameOf(g) as string;
    const at = epochMsOf(g?.valid_until ?? g?.validUntil);
    if (at === undefined) {
      ends[name] = null;
      continue;
    }
    if (Number.isNaN(at)) {
      unreadable.add(name);
      continue;
    }
    const held = ends[name];
    if (held === null) continue;
    if (held === undefined || at > held) ends[name] = at;
  }
  const out: Record<string, string | null> = {};
  for (const [name, at] of Object.entries(ends)) {
    if (at === null) out[name] = null;
    else if (!unreadable.has(name)) out[name] = new Date(at).toISOString();
  }
  return out;
}
