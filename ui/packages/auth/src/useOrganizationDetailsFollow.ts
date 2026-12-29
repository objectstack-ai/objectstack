/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { organizationDetailsEvents } from './organization-change-events.js';
import type { AuthClient, AuthOrganization } from './types.js';

export interface OrganizationDetailsFollowOptions {
  /** On only while a real session is held (not preview, not signed out). */
  active: boolean;
  client: AuthClient;
  setOrganizations: Dispatch<SetStateAction<AuthOrganization[]>>;
  setActiveOrganization: Dispatch<SetStateAction<AuthOrganization | null>>;
}

/**
 * objectstack#43980 — the console follows an organization the server renamed:
 * a metadata action that posted `organization/update` over the data lane or
 * through the action door (`organization-change-events.ts`).
 *
 * On each report it reads the organization list once and copies each row's
 * name, slug and logo onto the rows the provider holds and onto the active
 * organization, so every reader of either (the account row, the switcher, the
 * organizations page) says the new name. It never adds or drops a row and never
 * moves the active organization: a rename does neither, and a read that
 * overlaps a switch, a create or a leave must not undo that one's answer. The
 * session is not read, and no loading flag is raised, which would blank the page.
 */
export function useOrganizationDetailsFollow({
  active,
  client,
  setOrganizations,
  setActiveOrganization,
}: OrganizationDetailsFollowOptions): void {
  useEffect(() => {
    if (!active) return;
    let latest = 0;
    const unsubscribe = organizationDetailsEvents.subscribe(() => {
      const read = ++latest;
      void client.listOrganizations().then(
        (rows) => {
          // A later report's read, or the end of this session, outranks this one.
          if (read !== latest) return;
          const byId = new Map(rows.map((row) => [row.id, row]));
          setOrganizations((held) => {
            const next = held.map((org) => withDetailsOf(org, byId.get(org.id)));
            return next.some((org, i) => org !== held[i]) ? next : held;
          });
          setActiveOrganization((held) => held && withDetailsOf(held, byId.get(held.id)));
        },
        () => { /* an unanswered read changes nothing */ },
      );
    });
    return () => {
      latest = -1;
      unsubscribe();
    };
  }, [active, client, setOrganizations, setActiveOrganization]);
}

/** `held` with `read`'s name, slug and logo; the held object itself when they agree. */
function withDetailsOf(held: AuthOrganization, read: AuthOrganization | undefined): AuthOrganization {
  if (!read) return held;
  const same = held.name === read.name && held.slug === read.slug && (held.logo ?? null) === (read.logo ?? null);
  return same ? held : { ...held, name: read.name, slug: read.slug, logo: read.logo };
}
