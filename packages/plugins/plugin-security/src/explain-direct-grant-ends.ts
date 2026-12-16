// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { grantSetNameOf } from './grant-permission-set-name.js';

/**
 * [#41642] When each directly granted set's window closes, for the
 * `direct` source's `until` (ruling 「允许加只读字段」): per set name, over
 * the user's window-ACTIVE grant rows that belong to the organization
 * explained — the resolver's organization rule, a row applying only where its
 * organization is the active one — `null` when any such row is open-ended,
 * else the latest stored `valid_until`. A name with a bound that does not
 * parse is left out rather than guessed; so is every name when no
 * organization is active, since no stored grant applies then. Presentation
 * only: the resolver has already decided the set is held, and the engine
 * reads this map only for a set the resolver's split names as direct.
 */
export function directGrantEnds(activeRows: readonly any[], tenantId: string | undefined): Record<string, string | null> {
  const ends: Record<string, string | null> = {};
  if (!tenantId) return ends;
  const unreadable = new Set<string>();
  for (const g of activeRows) {
    const org = g?.organization_id ?? g?.organizationId;
    if (org == null || org === '' || String(org) !== tenantId) continue;
    const name = grantSetNameOf(g) as string;
    const raw = g?.valid_until ?? g?.validUntil;
    const until = raw == null || raw === '' ? undefined : String(raw);
    if (until === undefined) {
      ends[name] = null;
      continue;
    }
    if (Number.isNaN(Date.parse(until))) {
      unreadable.add(name);
      continue;
    }
    const held = ends[name];
    if (held === null) continue;
    if (held === undefined || Date.parse(until) > Date.parse(held)) ends[name] = until;
  }
  for (const name of unreadable) {
    if (ends[name] !== null) delete ends[name];
  }
  return ends;
}
