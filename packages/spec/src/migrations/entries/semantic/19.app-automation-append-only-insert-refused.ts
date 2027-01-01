// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The insert half of the append-only rule: 19.0 and 19.1 logged that a coming
// release refuses it, and since 19.1 an app's own ledger is open to the app
// (ruling records 6787890900 and 8013726162). No key and no accepted metadata
// value changes, so there is no tombstone, and no D2 conversion exists: whose
// ledger the row belongs in is the author's choice.
export const entry: SemanticMigration = {
  id: 'app-automation-append-only-insert-refused',
  surface:
    'a flow with `runAs: \'system\'`, a hook that runs as system (`runAs: \'system\'`, a system context it inherits, '
    + '`ctx.api.sudo()`), an action body or handler, or a job that inserts into an object declared '
    + '`managedBy: \'append-only\'` which its own app does not own: a platform one (`sys_audit_log`, `sys_activity`, '
    + '`sys_email` and their siblings) or another package\'s',
  replacement:
    'Send mail with `ctx.email.send` (capability `email.send`) instead of a row in `sys_email`, and add a timeline '
    + 'entry with `ctx.activity.append` (capability `activity.append`) instead of a row in `sys_activity`. For a '
    + 'record of the app\'s own, declare an append-only object in the app\'s package and insert into that. For another '
    + 'app\'s ledger, call an action or a flow of that app which adds the row. Code that the platform cannot '
    + 'attribute to an app (an action handler or a hook that host code registers, a flow registered from code with no '
    + 'source) inserts into no append-only object: declare it, with its `body`, in the package that owns the object.',
  reason:
    'The rows of an append-only object record what happened, and its owner writes them. 19.0 and 19.1 stored such an '
    + 'insert and logged once per kind and object that a coming release refuses it. The data middleware now refuses it '
    + 'with `PERMISSION_DENIED` (403), as it already refused the change or delete of such a row. The refusal says what the automation may not do; '
    + 'the server log names the owner. The body that writes '
    + 'is judged, not the one that set it off. A package that only extends the object is not its owner, and metadata '
    + 'stored in an environment is not the package\'s that ships the object. A run that waited and goes on, after a '
    + 'restart, with an older version of its flow is refused as well, because the version read back from the history '
    + 'names no app. Unchanged: an app\'s insert into its own ledger, a write by a person, reads, and the platform\'s '
    + 'own rows, the audit row of the automation\'s writes included. Measured at the change: the whole test suite of '
    + 'HotCRM on 19.1.0 logged the notice for none of its inserts, and no example app of this repository inserts into '
    + 'an append-only object.',
  acceptanceCriteria:
    'On 19.1, before the upgrade, run the app\'s tests and exercise its automations: the server log has no line with '
    + '`[Security] Deprecated: inserting into`. After it, each flow, hook, action and job that adds to an append-only '
    + 'object ends without `PERMISSION_DENIED`. Flow runs that wait on an older version of a flow which posts to a '
    + 'ledger are finished before the upgrade or started again after it.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows', 'hooks', 'actions', 'jobs', 'objects'] },
};
