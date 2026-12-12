// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24625] `sys_approval_request` free-text search scans everything the
 * ADR-0061 auto-default would, except the snapshot. A `$search` names every
 * searched column, and the snapshot guard refuses a query naming
 * `payload_json` to any reader withheld a field of any object — so with the
 * snapshot searched, such a reader's list search and global search sweep were
 * a 403. The declared list is held to the auto-default minus the snapshot, so
 * a textual field added later is a red here rather than silently unsearched.
 *
 * [ADR-0019 R3, #40399] `prior_values_json` holds the same subject record's
 * field values (the prior values and the readings of the record), served as
 * the snapshot is, so it stays out of the searched set beside it.
 */

import { describe, it, expect } from 'vitest';
import { resolveSearchFields } from '@objectstack/spec/data';
import { SysApprovalRequest } from './sys-approval-request.object.js';

const fields = SysApprovalRequest.fields as Record<string, { type?: string }>;
/** The columns that hold the subject record's field values. */
const SUBJECT_VALUE_COLUMNS = ['payload_json', 'prior_values_json'];

describe('sys_approval_request free-text search set', () => {
  it('is the auto-default set without the snapshot column and the prior values column', () => {
    const declared = resolveSearchFields({ fields, searchableFields: SysApprovalRequest.searchableFields });
    const auto = resolveSearchFields({ fields });
    for (const column of SUBJECT_VALUE_COLUMNS) {
      expect(auto).toContain(column);
      expect(declared).not.toContain(column);
    }
    expect([...declared].sort()).toEqual(auto.filter((f) => !SUBJECT_VALUE_COLUMNS.includes(f)).sort());
  });
});
