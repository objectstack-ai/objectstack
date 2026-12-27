// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a WIDENING of the null-guard refusal the
// `flow-hook-condition-injected-column-null-guard-at-build` entry records: a
// `beforeInsert` hook at or above the audit stamp's priority is judged as a
// hook on a stamped row. Notice only: nothing is refused that was accepted, so
// no metadata needs a change, and no D2 conversion exists.
export const entry: SemanticMigration = {
  id: 'before-insert-hook-stamped-column-ordering-by-priority',
  surface:
    'data.Hook condition on a hook whose events include beforeInsert, with a priority of 10 or more (none declared '
    + 'reads 100): an ordering comparison (<, <=, >, >=) or a binary + or - over record.created_at or record.updated_at '
    + 'with no != null guard. Accepted again by os validate / lint / compile / build and by the runtime publish gate. A hook with a '
    + 'priority below 10 is still refused, and so are *, /, % or a unary minus on either column and an '
    + 'unguarded previous. read',
  replacement:
    'Nothing to change. A guard the author added for this refusal (record.created_at != null && …) may stay or go; '
    + 'keep it on a hook whose priority is below 10.',
  reason:
    'Hooks run in ascending priority and the audit stamp (sys_stamp_audit_insert, beforeInsert, priority 10) writes '
    + 'created_at and updated_at on every insert, so only a beforeInsert hook below 10 reads them null. Measured on '
    + 'the engine\'s insert path for a member, a system and a context-less write: a condition at priority 1, 5 or 9 '
    + 'read both null; at 10, 11, 50, 100 or none it read the stamped values. At 10 the tie keeps registration order, '
    + 'and the stamp is registered before any package\'s hooks are bound. Both doors refused the unguarded ordering at '
    + 'every beforeInsert hook whatever its priority, so a hook at the default priority, which can never read null '
    + 'there, was refused. On an object the platform provisions no storage for (an external binding) there is no '
    + 'stamp, and it is still refused at every priority.',
  acceptanceCriteria:
    'os validate reports no expression-invalid null-guard error on an ordering over record.created_at or '
    + 'record.updated_at in a beforeInsert hook whose priority is 10 or more; one below 10 is still reported.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
