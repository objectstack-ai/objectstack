// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The sharing-rule half of `injected-column-field-type-judged`: a sharing
// rule's condition is judged with the types of the columns the platform adds.
// Notice only: no key is removed and no D2 conversion exists, because which
// date the author meant is not recorded.
export const entry: SemanticMigration = {
  id: 'sharing-rule-condition-injected-column-type-judged',
  surface:
    'A sharing rule condition (sharingRules[].condition) that orders (<, <=, >, >=) a column the platform adds to '
    + 'the object against a number. A date column (created_at, updated_at; _sync_pulled_at and _sync_deleted_at on a '
    + 'synced object) is an error, expression-invalid. A text column (queue; the text _sync_ columns on a synced '
    + 'object) is a warning. Given by os validate / lint / compile / build. Not '
    + 'the shape: a date column ordered against a date written as text (record.created_at > \'2026-01-01\'), '
    + 'equality, and a column the object declares itself, which keeps the verdict it had',
  replacement:
    'A date written as text: record.created_at > \'2026-01-01\'. A sharing rule condition takes no function call, so '
    + 'daysAgo() and addDays() are not available there. For a text column compare it with text: '
    + 'record.queue == \'support\'.',
  reason:
    'The check knew the names of these columns and not their types, so a sharing rule got no finding for a condition '
    + 'that is refused over a declared field of the same type, and at every other condition over these columns. A '
    + 'date and a number have no order an author can mean there. Stored metadata is not rewritten or refused at '
    + 'boot: the next validate or build of the package names the rule and the fix.',
  acceptanceCriteria:
    'os validate and os build report no expression-invalid finding at a sharing rule condition.',
  relevantWhen: { kind: 'stack-declares', keys: ['sharingRules'] },
};
