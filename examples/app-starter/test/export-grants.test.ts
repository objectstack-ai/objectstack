// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import stack from '../objectstack.config.js';

/**
 * Who may export in the starter, as this app declares it.
 *
 * No built-in permission set grants `allowExport`: not the `everyone` baseline
 * and not the built-in admin sets. So the starter carries one role set,
 * `biz_staff`, that reads and exports its three objects, and the organization
 * that installs it decides who holds that set. Its other set, `biz_member`,
 * is the one every member holds: it exports nothing, because the platform
 * refuses an export grant on a set bound to `everyone`.
 *
 * Export is `read ∧ allowExport` (the spec's `objectPermissionGrants`), so an
 * entry counts only when it also reads.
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

describe('starter export grants', () => {
  it('the staff role reads and exports companies, contacts and articles', () => {
    const permissions = ((stack as AnyRec).permissions ?? []) as AnyRec[];
    expect(exportRoster(permissions)).toEqual({
      biz_member: [],
      biz_staff: ['biz_article', 'biz_company', 'biz_contact'],
    });
  });

  it('only the member set is suggested for the everyone baseline, not the role set', () => {
    const permissions = ((stack as AnyRec).permissions ?? []) as AnyRec[];
    expect(permissions.filter((ps) => ps.isDefault === true).map((ps) => ps.name)).toEqual(['biz_member']);
  });

  it('every member reads, adds and edits the three objects, and may not delete', () => {
    const permissions = ((stack as AnyRec).permissions ?? []) as AnyRec[];
    const member = permissions.find((ps) => ps.name === 'biz_member')!;
    const objects = member.objects as Record<string, AnyRec>;
    expect(Object.keys(objects).sort()).toEqual(['biz_article', 'biz_company', 'biz_contact']);
    for (const p of Object.values(objects)) {
      expect(p).toMatchObject({ allowRead: true, allowCreate: true, allowEdit: true });
      expect(p.allowDelete).not.toBe(true);
    }
  });
});
