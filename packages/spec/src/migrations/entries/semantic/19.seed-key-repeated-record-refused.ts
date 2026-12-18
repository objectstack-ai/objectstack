// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a record of an `upsert` or `update` seed that
// repeats the key of an earlier record of its dataset (#41938): refused at
// load, and by the author-time rule
// `seed-record-key-repeated` at the runtime save door and in `os validate` /
// `build` / `lint`. No conversion: which of the two records is meant is the
// author's choice.
export const entry: SemanticMigration = {
  id: 'seed-key-repeated-record-refused',
  surface:
    'data.Seed.records (a seed dataset in `defineStack({ data })`, `defineSeed`, a `seed` metadata item, or a package '
    + 'body\'s seed) in `upsert` or `update` mode: two records of one dataset with the same value for every field of '
    + 'the dataset\'s `externalId` (`name` when the dataset names none). `ignore`, the default mode, is unchanged',
  replacement:
    'Remove one of the two records, or give the later one a key value of its own; when the records are meant to be '
    + 'different rows, key the dataset on a field, or a list of fields, whose values differ',
  reason:
    'A seed load reads the rows the object already holds once, before the dataset, and matches each record to one by '
    + 'the dataset\'s `externalId`. In an `upsert` dataset two records with the same key both found nothing on the '
    + 'first load and both were inserted, two rows for one key with a success receipt; every later boot, install, '
    + 'upgrade or publish wrote both records over the one row the key finds, so its values flipped between them and '
    + 'no replay was a no-op. An `update` dataset wrote both over that row on every load. In those two modes the load '
    + 'now keeps the first record of a key and refuses each later one before anything of it is written: the load '
    + 'result carries one error naming the object, both record indexes, the key and its value, the boot log says it '
    + 'once per dataset, and every other record loads. Publishing such a seed is refused with the same names, and '
    + '`os validate` / `build` report it. An `ignore` dataset never writes a row it matched, so its repeated keys '
    + 'still land as stable rows and are not judged. Stored seeds are not rewritten or refused at boot. Rows earlier '
    + 'loads duplicated are data, not metadata, and are left as they are: delete the extra row by hand.',
  acceptanceCriteria:
    'os validate reports no `seed-record-key-repeated`; after two restarts over the same database each seeded '
    + 'object holds one row per key, and the seed load result carries no repeated-key refusal.',
  relevantWhen: { kind: 'stack-declares', keys: ['data'] },
};
