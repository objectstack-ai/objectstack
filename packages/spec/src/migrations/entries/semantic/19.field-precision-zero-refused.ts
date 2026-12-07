// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a field declaring `precision: 0`, refused at
// authoring (accept-set narrowing; `FieldSchema.precision` is now
// `z.number().int().min(1)`). No conversion: deleting the key would make every
// value writable, changing what the field accepts, and whether the author meant
// "zero decimal places" (`scale: 0`) or a real digit bound is theirs to say.
export const entry: SemanticMigration = {
  id: 'field-precision-zero-refused',
  surface:
    'object field `precision: 0` — on `number`, `currency`, `percent`, `rating` or `slider` (or any type) in '
    + '`defineStack({ objects })`, an object extension\'s fields, an `object` metadata item or a standalone `field` '
    + 'metadata item saved through the metadata save door',
  replacement:
    'On a `number`, `percent`, `rating` or `slider` field meant as a whole number, `scale: 0` and no `precision` (or '
    + 'a positive `precision` such as `precision: 10, scale: 0`); on a `currency` field, delete `precision`: its '
    + 'decimal places are the currency\'s own and `scale` is refused there; '
    + 'for a digit bound, the total digit count as a positive integer (`precision: 10, scale: 2` holds up to '
    + '99999999.99); for no digit limit, no `precision` at all',
  reason:
    '`precision` is the TOTAL digit count of the value (the `p` of a DECIMAL(p, s)), enforced on writes as '
    + '`max_precision`, so a field declaring `precision: 0` accepted only the value 0 and refused every other write '
    + '("at most 0 digits in total"), after a save and a publish that both answered clean. The declaration is '
    + 'measurably written by authors who meant zero decimal places, which is `scale: 0`. The schema now refuses it '
    + 'at `os validate`, `defineStack`, the metadata save door and the publish, with a sentence that names `scale`. '
    + 'A stored object row is not rewritten: an active row keeps loading and keeps its old write behaviour until the '
    + 'object is next saved, and that save, like the publish of a draft stored before this release, is refused until '
    + 'the declaration is fixed. A stored object extension row declaring it registers the same way, every field it '
    + 'adds still served, and the boot logs one error-level `[metadata_spec_invalid]` line naming the row, the path '
    + 'and this entry. There is no mechanical rewrite: dropping the key would silently make every value '
    + 'writable, and only the author knows whether they meant `scale: 0` or a real digit bound',
  acceptanceCriteria:
    'No field declares `precision: 0`; `os validate` passes; each former `precision: 0` field accepts the values the '
    + 'author intends (a whole-number field refuses a fractional write with `max_scale` under `scale: 0`), and a '
    + 'field declaring a positive `precision` behaves exactly as before.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
