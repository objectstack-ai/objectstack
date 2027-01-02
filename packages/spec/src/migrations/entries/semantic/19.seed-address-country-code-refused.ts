// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a seed value the record validator now refuses
// (objectstack#48013): an address whose `countryCode` is no ISO 3166-1 alpha-2
// code. No conversion: `UK` has one likely reading, but which country a wrong
// code stands for is the author's to say.
export const entry: SemanticMigration = {
  id: 'seed-address-country-code-refused',
  surface:
    'data.Seed.records (a seed dataset in `defineStack({ data })`, `defineSeed`, a `seed` metadata item, or a package '
    + 'body\'s seed): an address, for a field its object declares '
    + '`type: \'address\'`, whose `countryCode` is not an ISO 3166-1 alpha-2 code in capitals. An address without a '
    + '`countryCode` is taken as before',
  replacement:
    'Write the code of the country: FROM `countryCode: \'UK\'` TO `countryCode: \'GB\'`, FROM `\'fr\'` TO `\'FR\'`, FROM '
    + '`\'USA\'` TO `\'US\'`. A country outside the standard goes into `country` as a name, with no `countryCode`',
  reason:
    'The value was stored as written, by a seed as by any other write. The refusal came later and elsewhere: a field '
    + 'that copies the code and declares `valueDomain: \'iso_3166_alpha2\'` refused every later save of the record. A '
    + 'write now refuses the code on the address, and a seed is a write. It is judged at the seed load only: '
    + '`os validate` and `os build` pass, because they judge no structured value. The load drops the one record it '
    + 'refuses, names its object, its index and the field in the log, and writes every other record, so the '
    + 'environment still boots, with that row missing. Rows stored earlier are data, not metadata, and are left as they are: an edit that does '
    + 'not change the code is not refused for it. There is no mechanical rewrite: only the author knows which '
    + 'country was meant',
  acceptanceCriteria:
    'After a first boot over an empty database the seed load result carries no record refused with "the country code '
    + '(countryCode) must be", and every seeded object holds one row per record. A green `os validate` says nothing '
    + 'about it.',
  relevantWhen: { kind: 'stack-declares', keys: ['data'] },
};
