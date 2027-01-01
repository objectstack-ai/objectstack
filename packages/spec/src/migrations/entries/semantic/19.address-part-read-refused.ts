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
    + '`visibleWhen`, `readonlyWhen` and `requiredWhen`, a validation rule, an action\'s conditions, a sharing rule, a '
    + 'hook condition and a flow condition. (2) A field\'s `expression` whose value is a `.?` read that no '
    + '`.orValue(...)` closes: `record.ADDRESS.?city`. Not the shape: an address on a linked record '
    + '(`record.account.ADDRESS.PART`), and a page\'s own conditions',
  replacement:
    '(1) Write the part\'s declared name: `zip` and `zipCode` are `postalCode`, `country_code` is `countryCode`. '
    + '(2) Close the read: `record.ADDRESS.?city.orValue(null)`. A record saved before the address shape was closed may '
    + 'hold its postal code under `zipCode` only; an expression that read it there did answer for that record. Fill '
    + '`postalCode` on such records before or with the change, or they read as empty',
  reason:
    'An address is a closed shape, so no save writes another part. On a record without it, a computed field that reads '
    + 'the unknown part is empty, and a validation rule or `requiredWhen` that reads it directly refuses the save. '
    + 'A `.?` read answers an optional, not the text: a stored field refused the save whether or not the part was '
    + 'filled in, and a `formula` field read `{}`. Nothing said so when the expression was written. Stored metadata is '
    + 'not rewritten or refused at boot; the next save or publish of an item that carries such a read is refused with '
    + 'the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error that names an address part; a save or publish of every object, '
    + 'action, hook and flow the package carries succeeds; no record an expression reads the postal code of holds '
    + '`zipCode` without `postalCode`.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'hooks', 'sharingRules', 'flows'],
  },
};
