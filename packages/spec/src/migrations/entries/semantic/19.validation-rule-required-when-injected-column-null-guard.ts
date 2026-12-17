// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the null-guard refusal over injected system
// columns at the validation-rule and `requiredWhen` sites, the sequel of the
// flow / hook one (`flow-hook-condition-injected-column-null-guard-at-build`).
// Notice only: no key is removed and no D2 conversion exists, because whether
// a null value should pass or fail the rule is the author's call.
export const entry: SemanticMigration = {
  id: 'validation-rule-required-when-injected-column-null-guard',
  surface:
    'data.Object validations[] (every predicate a rule carries, nested conditional branches included, on an object or '
    + 'an objectExtensions entry) and the requiredWhen of a field an object declares: an ordering or arithmetic operator applied, with no '
    + '!= null guard, to an injected system column the object does not declare itself (organization_id, owner_id, '
    + 'created_by, updated_by, owning_business_unit_id, queue, and on a synced object the five _sync_ provenance '
    + 'columns). Refused as expression-invalid by os validate / lint / '
    + 'compile / build, by the runtime publish gate on an object write and on an object_extension write (a rule the '
    + 'extension adds, judged against its target\'s injected columns), and by the MCP validate_expression tool at a '
    + 'validation site. created_at and updated_at are not judged',
  replacement:
    'Guard the column in the same branch: record.owner_id != null && record.owner_id > \'a\'. has() is no guard.',
  reason:
    'Both doors judged these two sites over the declared fields only, so they accepted the predicate, and the write '
    + 'it guards then failed at run time. The rules run before the SQL driver fills organization_id, so it is null on '
    + 'every create (data API, REST, import, flow); a system write (an isSystem data-API write, a flow running as '
    + 'system) stores null in owner_id and created_by, which an update of that row still reads. On a synced object a '
    + 'system-context write is not the pull, and the engine refuses a _sync_ column in any write but the pull\'s, so '
    + 'the row it creates holds null in all five _sync_ columns; _sync_run_id is null on a pull no ledger keeps the '
    + 'run of, and _sync_deleted_at on every row no delete has marked (the flow and hook sites judged all five '
    + 'already). CEL has no ordering '
    + 'or arithmetic over null, so the predicate aborts and the write is refused (an advisory rule is skipped '
    + 'instead). Stored metadata is not rewritten or refused at boot. The next publish of an object carrying such a '
    + 'predicate is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid null-guard error naming the column on a validation rule or a '
    + 'requiredWhen; a publish of every object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
