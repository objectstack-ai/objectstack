// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import stack from '../objectstack.config.js';

/**
 * Who may export in the showcase, as this app declares it.
 *
 * No built-in permission set grants `allowExport`: not the `everyone` baseline
 * (`member_default`) and not the built-in admin sets. So the Export button on a
 * showcase list appears only for a member whose app set grants it. The roles
 * that take data out in a real business carry it: contributors their own work,
 * managers and executives the pipeline they oversee, auditors their evidence,
 * operations the records it reconciles. The rest carry none on purpose (the
 * reasons are in `src/security/permission-sets.ts`), and the `everyone` and
 * `guest` anchor sets may not carry it at all.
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

describe('showcase export grants', () => {
  it('each role exports what it would in a real business, and no one else does', () => {
    const permissions = ((stack as AnyRec).permissions ?? []) as AnyRec[];
    expect(exportRoster(permissions)).toEqual({
      showcase_contributor: ['showcase_project', 'showcase_task'],
      showcase_manager: ['showcase_contact', 'showcase_inquiry'],
      showcase_executive: ['showcase_inquiry'],
      showcase_auditor: ['showcase_inquiry', 'showcase_invoice', 'showcase_invoice_line', 'showcase_private_note'],
      showcase_ops: [
        'showcase_announcement',
        'showcase_business_unit',
        'showcase_category',
        'showcase_inquiry',
        'showcase_invoice',
        'showcase_project_membership',
        'showcase_team',
      ],
      showcase_member_default: [],
      showcase_guest_portal: [],
      showcase_field_ops_delegate: [],
      showcase_client_liaison: [],
      showcase_employee_number_lock: [],
      showcase_people_admin: [],
    });
  });
});
