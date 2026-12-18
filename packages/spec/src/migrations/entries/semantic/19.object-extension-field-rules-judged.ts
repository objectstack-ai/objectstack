// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the field-rule verdicts a field an
// objectExtensions entry adds now gets, the verdicts a field the object
// declares already got. Notice only: no key is removed and no D2 conversion
// exists, because the repair depends on what the predicate means.
export const entry: SemanticMigration = {
  id: 'object-extension-field-rules-judged',
  surface:
    'data.ObjectExtension fields[]: the requiredWhen, readonlyWhen, visibleWhen, settledWhen and uiReadonlyWhen of a '
    + 'field an objectExtensions entry adds, each option visibleWhen and conditionalFormatting condition, and a '
    + 'required field\'s visibleWhen. Judged as a field the object declares is judged: a bare field reference, an '
    + 'unknown field, a root the slot does not bind, a parent read on an object without exactly one master_detail, '
    + 'a read through a reference in requiredWhen / readonlyWhen, and an ordering or arithmetic operator applied with '
    + 'no != null guard to a nullable column in requiredWhen. Refused as expression-invalid (the required + '
    + 'visibleWhen shapes warned) by os validate / lint / compile / build and by the runtime publish gate on an '
    + 'object_extension write, located at object T · objectExtensions[i] · field F',
  replacement:
    'Fix the predicate as on a declared field: spell the read record.FIELD, guard a nullable column in the same branch '
    + '(record.amount != null && record.amount > 1000), and move a read through a reference into a validations[] '
    + 'script rule, which reads one hop.',
  reason:
    'The registry folds a field an extension adds into its target, so the write path evaluates its requiredWhen and '
    + 'readonlyWhen exactly as a declared field\'s, and since ADR-0137 D2 a predicate that faults refuses the write. '
    + 'Both doors walked an extension\'s fields for their formula expression only, so they accepted a predicate they '
    + 'refuse on a declared field, and every write it faulted on was refused at run time: an unguarded '
    + 'record.amount > 1000 with amount empty, or a read through a reference on every write. Stored metadata is not '
    + 'rewritten or refused at boot. The next publish of an extension carrying such a predicate is refused with the '
    + 'fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error on a field an objectExtensions entry adds; a publish of every '
    + 'object_extension the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};
