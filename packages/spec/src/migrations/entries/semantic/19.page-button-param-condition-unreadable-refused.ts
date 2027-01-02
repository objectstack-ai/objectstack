// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The param conditions of an action written on a page are judged as a
// declared action's are (#48326). Notice only: no key is removed and no D2
// conversion exists, because the param the author meant is theirs to name.
export const entry: SemanticMigration = {
  id: 'page-button-param-condition-unreadable-refused',
  surface:
    'A `visibleWhen` or `requiredWhen` of an action param that cannot be evaluated, where the action is written '
    + 'on a page (`expression-invalid`, error): in the `action` of an `element:button`, in the `properties` of an '
    + '`action:button` or `action:icon`, or in an `actions[]` member of an `action:group` or `action:menu`. Refused: a '
    + 'condition that reads a name which is no param of that action, a root other than `record` and `current_user`, a '
    + 'member of `current_user` other than `id`, `positions`, `isPlatformAdmin` and `organizationId`, or a field '
    + 'through a picked record; one that calls a working-day function; one that fails while a param has no value; and params whose `visibleWhen` read each other in a circle. A '
    + 'page of an earlier release can hold such a condition on an action row, where `params` is open and both keys were '
    + 'taken without a word; on an `element:button` they were refused as unknown keys',
  replacement:
    'Read another param of the same action as `record.PARAM`; the message names the nearest one. Test a param before an '
    + 'operator that has no answer for an empty value: `record.amount != null && record.amount > 1000`. A condition on '
    + 'the page or on a feature belongs in `visible`. To read a field of the record, declare a param for it with '
    + '`defaultFromRow: true`',
  reason:
    'The dialog the button opens cannot evaluate such a condition: a param with a broken `visibleWhen` was always asked '
    + 'for, and one with a broken `requiredWhen` was never required. Nothing said so when the page was saved. Stored pages are '
    + 'not rewritten or refused at boot; the next save or publish that carries such a condition is refused with the fix '
    + 'named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error located at a param of an action written on a page; a save or publish of every '
    + 'page the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
