// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The View All Fields review list of `os migrate meta --stored` names, under an
 * entry with Modify All, each own field row protocol 19 narrows beside it — the
 * same shape `os migrate meta --from 18` names in a source. A stored set is
 * never rewritten, and adding `viewAllFields: true` through the API does not
 * restore such a row, so the list says so per row. An entry with no such row
 * keeps the shape and the line it always had.
 */

import { describe, expect, it } from 'vitest';
import { collectViewAllFieldsReview, formatStoredMigrationReport, type StoredMigrationReport } from './stored-migration.js';

const SET = {
  name: 'hr_manager',
  objects: {
    contact: { allowRead: true, allowEdit: true, viewAllRecords: true, modifyAllRecords: true },
    account: { allowRead: true, viewAllRecords: true },
  },
  fields: {
    'contact.salary': { readable: false },
    'contact.grade': { readable: true },
    // View All alone: the own row bound on 18 already, so nothing to name.
    'account.revenue': { readable: false },
  },
};

// Asserted rather than annotated: the report grows members this file does not read.
const report = (viewAllFieldsReview: StoredMigrationReport['viewAllFieldsReview']): StoredMigrationReport => ({
  apply: false,
  protocol: '19.0.0',
  scanned: 1,
  canonical: 1,
  pending: 0,
  rewritten: 0,
  skipped: 0,
  failed: 0,
  rows: [],
  decisionModeReview: [],
  viewAllFieldsReview,
}) as StoredMigrationReport;

describe('the stored View All Fields review list names the own field rows beside Modify All', () => {
  it('carries `ownFieldRows` on the Modify All entry only, with the protocol-19 answer of each row', () => {
    const entries = collectViewAllFieldsReview(SET);
    expect(entries).toEqual([
      {
        object: 'contact',
        bits: ['viewAllRecords', 'modifyAllRecords'],
        ownFieldRows: [
          expect.objectContaining({ field: 'contact.salary', protocol18: 'read-and-edit', protocol19: 'hidden' }),
          expect.objectContaining({ field: 'contact.grade', protocol18: 'read-and-edit', protocol19: 'read-only' }),
        ],
      },
      // No own row narrows beside View All: the member is absent, not empty.
      { object: 'account', bits: ['viewAllRecords'] },
    ]);
  });

  it('prints each narrowed row under its entry, and nothing extra under an entry without one', () => {
    const scope = { id: 'r_1', name: 'hr_manager', organizationId: null, packageId: null, state: 'active' as const };
    const lines = formatStoredMigrationReport(report(collectViewAllFieldsReview(SET).map((e) => ({ ...scope, ...e }))));
    const contact = lines.findIndex((l) => l.includes("objects entry 'contact'"));
    expect(lines[contact + 1]).toContain("own field row 'contact.salary' beside Modify All: protocol 18 read and edit, protocol 19 hidden");
    expect(lines[contact + 2]).toContain("own field row 'contact.grade' beside Modify All: protocol 18 read and edit, protocol 19 read only");
    const account = lines.findIndex((l) => l.includes("objects entry 'account'"));
    expect(lines[account + 1]).not.toContain('own field row');
  });
});
