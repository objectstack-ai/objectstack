// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of two seed values the record validator now refuses
// (maintainer ruling, record 8206202819, on objectstack#42846): a `color` that
// is not hex, and a `vector` of another length than its field declares. The
// authoring doors judge a seed value with the same validator, but leave every
// structured value to the load, so they name the color and not the vector.
// No conversion: which hex a color name stands for, and whether the numbers or
// the declared length is wrong, is the author's call.
export const entry: SemanticMigration = {
  id: 'seed-color-and-vector-length-refused',
  surface:
    'data.Seed.records (a seed dataset in `defineStack({ data })`, `defineSeed`, a `seed` metadata item, or a package '
    + 'body\'s seed): a value for a field its object declares `type: \'color\'` that is not `#rgb`, `#rgba`, '
    + '`#rrggbb` or `#rrggbbaa`; and a value for a `type: \'vector\'` field that declares `dimensions`, where the '
    + 'list has another number of entries. A vector field without `dimensions` takes any length, as before',
  replacement:
    'For a color, write its hex form, in either case: FROM `\'red\'` TO `\'#ff0000\'`; `rgb(...)` and `hsl(...)` '
    + 'text, a hex value without its `#` and one with spaces around it are written the same way. For a vector, give '
    + 'as many numbers as the field declares: FROM `[0.1, 0.2, 0.3]` in a field of `dimensions: 4` TO a list of 4 '
    + 'numbers; or, when the list is right, correct the field: FROM `dimensions: 1536` TO the length its embeddings '
    + 'have. A record that needs no value leaves the field out',
  reason:
    'Both values were stored as written, by a seed as by any other write, so a color field held text no color can be '
    + 'drawn from and a vector field held lists that cannot be compared with one another. A write now refuses them, '
    + 'and a seed is a write. The two are found at different doors. A color is judged while authoring: `os validate` '
    + 'and `os build` exit 1 and name where it sits (`data[0].records[1].brand_color`), and the seed load refuses it '
    + 'too, for an artifact built before this version. A color given as an expression, or in a dataset '
    + 'whose object the stack does not declare, is left to the load. A vector\'s length is judged at the seed load only: `os validate` '
    + 'and `os build` pass, because they judge no structured value. The load drops the one record it refuses, names '
    + 'its object, its index and the field in the log, and writes every other record, so the environment still '
    + 'boots, with that row missing. Rows an earlier load stored are data, not metadata, and are left as they are. '
    + 'There is no mechanical rewrite: only the author knows which color was meant, and whether the numbers or the '
    + 'declared length is wrong',
  acceptanceCriteria:
    '`os validate` and `os build` exit 0 with no "must be a hex color" line for a seed record; after a first boot '
    + 'over an empty database the seed load result carries no record refused with "must be a hex color" or "must be a '
    + 'list of N numbers", and every seeded object holds one row per record. The second half is the only check of a '
    + 'vector: a green `os validate` says nothing about its length.',
  relevantWhen: { kind: 'stack-declares', keys: ['data'] },
};
