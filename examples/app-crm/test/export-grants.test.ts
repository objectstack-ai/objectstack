// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import stack from '../objectstack.config.js';

/**
 * Who may export in the CRM, as this app declares it.
 *
 * No built-in permission set grants `allowExport`: not the `everyone` baseline
 * (`member_default`) and not the built-in admin sets. So the Export button on a
 * CRM list appears only for a member whose app set grants it, and this app's
 * answer is: every sales role (rep, manager, finance approver all hold
 * `crm_sales_user`) exports the six objects it works; the public-form set
 * exports nothing.
 *
 * Export is `read ∧ allowExport` (the spec's `objectPermissionGrants`), so an
 * entry counts only when it also reads. A set with no export grant maps to
 * `[]`, so the roster pins who is left without one as well as who has it.
 */

type AnyRec = Record<string, unknown>;

function exportRoster(permissions: readonly AnyRec[]): Record<string, string[]> {
  const roster: Record<string, string[]> = {};
  for (const ps of permissions) {
    const objects = (ps.objects ?? {}) as Record<string, AnyRec>;
    roster[String(ps.name)] = Object.entries(objects)
      .filter(([, p]) => p.allowExport === true
        && (p.allowRead === true || p.viewAllRecords === true || p.modifyAllRecords === true))
      .map(([name]) => name)
      .sort();
  }
  return roster;
}

describe('CRM export grants', () => {
  it('every sales role exports the objects it works; the public-form set exports nothing', () => {
    const permissions = ((stack as AnyRec).permissions ?? []) as AnyRec[];
    expect(exportRoster(permissions)).toEqual({
      crm_sales_user: [
        'crm_account',
        'crm_activity',
        'crm_contact',
        'crm_lead',
        'crm_opportunity',
        'crm_opportunity_line_item',
      ],
      guest_portal: [],
    });
  });
});
