// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #46190: `defineStack` no longer refuses a record depth that
// is used without `requires: ['hierarchy-security']`, so the code of that
// refusal leaves `ErrorCode`. A code is wire vocabulary, not a metadata key:
// there is no authored source for a D2 conversion and no tombstone, and this
// entry is the notification.
export const entry: SemanticMigration = {
  id: 'stack-hierarchy-scope-capability-code-retired',
  surface:
    'error.code value STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED: the code `defineStack` threw when a permission set used '
    + '`unit`, `unit_and_below` or `own_and_reports` as a `readScope` or `writeScope` and `requires` did not name '
    + '`hierarchy-security`. It is no longer a member of `ErrorCode` or `ERROR_CODE_LEDGER`',
  replacement:
    'nothing: delete any branch on `STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED`. A stack uses the three depths without a '
    + 'declaration, and one that still declares `hierarchy-security` builds as before',
  reason:
    'ADR-0057, the note of 2026-12-27 on the open and paid seam, and ADR-0117 D9: record sharing '
    + '(`@objectstack/plugin-sharing`) applies the record depths in every edition, so the build-time refusal is gone and '
    + 'nothing raises its code. ADR-0112 takes a code out of the ledger with its last producer. ADR-0087.',
  acceptanceCriteria:
    'Search your code for `STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED` and delete each branch on it: the branch can no longer '
    + 'run, so nothing else changes. Code that types the value as `ErrorCode` stops compiling at that place. The rule '
    + '`hierarchy-scope-capability-required`, which refuses to publish such a permission set on a server that has no '
    + 'hierarchy resolver, stays as it is. No metadata document needs an edit.',
};
