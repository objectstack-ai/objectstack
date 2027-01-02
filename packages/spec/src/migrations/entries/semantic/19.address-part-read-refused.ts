// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An expression that reads one part of an address field is judged for the two
// mistakes the runtime answered in silence or with a refused save (#47728).
// Notice only: no key is removed, and no D2 conversion exists, because which
// part the author meant is theirs to say. Measured first-party exposure at this
// change (this repository and HotCRM): zero.
export const entry: SemanticMigration = {
  id: 'address-part-read-refused',
  surface:
    'A CEL expression that reads a part of an `address` field of its object, as `record.ADDRESS.PART` or '
    + '`previous.ADDRESS.PART`, in any spelling (`.`, `.?`, `["PART"]`, `[?"PART"]`). Two shapes are refused as '
    + 'expression-invalid. (1) A PART that is none of street, city, state, postalCode, country, countryCode and '
    + 'formatted (`zip`, `zipCode`, `country_code`): in a field\'s `expression` (stored or `formula`), its '
    + '`visibleWhen`, `readonlyWhen`, `requiredWhen`, `settledWhen`, `uiReadonlyWhen` and `conditionalFormatting` '
    + 'conditions, a select option\'s `visibleWhen`, an object\'s `uiReadonlyWhen`, a field group\'s `visibleWhen`, a '
    + 'validation rule, an action\'s conditions, a sharing rule, a hook condition and a flow condition. (2) A field\'s `expression` whose value is a `.?` read that no '
    + '`.orValue(...)` closes: `record.ADDRESS.?city`. Not the shape: an address on a linked record '
    + '(`record.account.ADDRESS.PART`), and a page\'s own conditions',
  replacement:
    '(1) Write the part\'s declared name: `zip` and `zipCode` are `postalCode`, `country_code` is `countryCode`. '
    + '(2) Close the read: `record.ADDRESS.?city.orValue(null)`. A stored address may hold '
    + 'an undeclared part, and an expression that read it did answer for that record. `os migrate value-shapes` counts '
    + 'such records field by field, with sample ids. Move the value before the expression: `zip` and `zipCode` to `postalCode`; a part with no declared '
    + 'counterpart (`district`) to a declared part or to a field of its own, which the expression then reads',
  reason:
    'The declared shape of an address is closed, and the write path enforces it only where the deployment has attested '
    + '`adr-0104-value-shapes` or set `OS_DATA_VALUE_SHAPE_STRICT_ENABLED=1`; everywhere else a write that carries an '
    + 'undeclared part is admitted with a warning. The expression is refused under both. On a record without the part, a computed field that reads '
    + 'the unknown part is empty, and a validation rule or `requiredWhen` that reads it directly refuses the save. '
    + 'A `.?` read answers an optional, not the text: a stored field refused the save whether or not the part was '
    + 'filled in, and a `formula` field read `{}`. Nothing said so when the expression was written. Stored metadata is '
    + 'not rewritten or refused at boot; the next save or publish of an item that carries such a read is refused with '
    + 'the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error that names an address part; a save or publish of every object, '
    + 'action, hook and flow the package carries succeeds; `os migrate value-shapes` '
    + 'reports no undeclared part on an address field that an expression reads.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'hooks', 'sharingRules', 'flows'],
  },
};
