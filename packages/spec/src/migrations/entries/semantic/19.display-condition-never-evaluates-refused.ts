// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46879. Notice only: no key is removed and no D2 conversion exists, because
// which condition the author meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'display-condition-never-evaluates-refused',
  surface:
    'A display condition that parses but that the engine refuses on every evaluation: `visibleWhen` on a page component, a '
    + 'form section or a form field, and `visible` on an app navigation entry (`navigation[]`, `areas[].navigation[]` and '
    + 'every `children`). On all four, value types that never fit together (`1 + "x" > 2`, `type == \'grid\'`, '
    + '`record.?total > 1`) are now refused as `visibility-predicate-type-fault`. On a navigation entry, a function the '
    + 'engine does not register and `has()` over anything but a field selection are refused too, as '
    + '`visibility-predicate-unknown-function` and `visibility-predicate-has-argument`; pages and forms refused those '
    + 'already. Judged by `os validate` / `lint` / `build` and when a page, form or app is saved or published',
  replacement:
    'Write a condition that evaluates. Compare values of one type. Write a field with its root: `record.type == \'grid\'` '
    + 'in place of `type == \'grid\'`. For a field that may be missing, write '
    + '`has(record.total) && record.total != null && record.total > 1` in place of `record.?total > 1` (`data` in place of '
    + '`record` on a metadata-editing form and for a navigation entry\'s `dataSource`). On a navigation entry, call a '
    + 'registered function or test the viewer: `\'org_admin\' in current_user.positions`. To show the element to everyone, '
    + 'leave the condition out',
  reason:
    'The console hides a page component or a navigation entry whose condition cannot be evaluated, so it was hidden from '
    + 'every viewer, its author included; a form section or field was shown to everyone, as if it had no condition. '
    + 'Nothing said so when it was saved. Only what is certain from the text is refused: a fault that depends on the '
    + 'viewer or on the data is not. Stored metadata is not rewritten or refused at boot; the next save or publish of a '
    + 'page, form or app that carries such a condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no visibility-predicate-* error; a save or publish of every page, form and app the package '
    + 'carries succeeds, and each element shows for the viewers and records its condition names.',
  relevantWhen: { kind: 'stack-declares', keys: ['apps', 'forms', 'pages'] },
};
