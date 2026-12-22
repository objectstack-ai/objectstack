// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the rule `seed-record-key-repeated`: two records
// of `upsert` or `update` seeds that write one row. Three shapes are refused:
// two records of one dataset with one key (#41938); two datasets of one object
// in one package whose records share a key and set one column to different
// values (#41986); and the same between two packages, where a masked column
// both set is refused whatever the values (#42086, #42071, #42142). The load
// refuses all three; `os validate` / `build` / `lint` report what one stack
// shows; the runtime publish door sees one dataset, so it refuses the first only.
// No conversion: which value is meant is the author's choice.
export const entry: SemanticMigration = {
  id: 'seed-key-repeated-record-refused',
  surface:
    'data.Seed.records (a seed dataset in `defineStack({ data })`, `defineSeed`, a `seed` metadata item, or a package '
    + 'body\'s seed) in `upsert` or `update` mode, where two records have the same value for every field of the '
    + 'dataset\'s `externalId` (`name` when the dataset names none): two records of one dataset; or two records of two '
    + 'datasets of one object, in one package or in two packages, that also set the same column to different values. '
    + 'Between two packages, a `secret` or `password` column that both set is refused whatever the values are. '
    + '`ignore`, the default mode, is unchanged',
  replacement:
    'In one dataset: remove one of the two records, or give the later one a key value of its own; when the records '
    + 'are meant to be different rows, key the dataset on a field, or a list of fields, whose values differ. In two '
    + 'datasets: set the column in one of the two records only, give both the same value, or make one of the two '
    + 'datasets `ignore`. For a `secret` or `password` column that two packages set, the same value is refused too: '
    + 'set it in one package only, or make one of the two datasets `ignore`',
  reason:
    'Such records never settled. In one `upsert` dataset both were inserted on the first load, two rows for one key '
    + 'with a success receipt, and every later load wrote both over the one row the key finds; an `update` dataset '
    + 'wrote both on every load. Two datasets of one object wrote that row once each on every load, and the later '
    + 'value won. The load now keeps the earlier record and refuses the later one before anything of it is written; '
    + 'every other record loads. The load result carries one error per refused record, naming the object, both '
    + 'records and the key, and for two datasets the columns; the boot log says it once per dataset. Between two '
    + 'packages the error names both, and the package earlier in the environment\'s load order keeps its value: the '
    + 'configured apps in their order, then the installed packages. So a value may change once, on the first load '
    + 'with this version, or after a reorder that puts the two packages the other way round. Boot, hot reload, '
    + 'install, upgrade, reseed, draft publish and the seeding of a new organization all refuse it. `os validate`, '
    + '`os build` and `os lint` report it for the datasets and packages of one stack; they cannot see a package '
    + 'installed separately, and they leave date and time columns to the load. Publishing one `seed` item, or saving '
    + 'it live, is refused when two of its own records share a key. A clash with another dataset is refused by the next '
    + 'load that carries both datasets: saving one item runs no load, and the load a publish runs carries the seeds '
    + 'published together and the packages ahead of theirs. Still legal between two datasets: columns the two '
    + 'records do not share, values stored as equal, any pair with an `ignore` side, and datasets whose `env` or '
    + '`locale` lists never meet. Some columns are not compared, so two values there are not refused: `id`, '
    + 'roll-ups, create-only columns, reference and pointer columns, a value that is an expression, a list or an '
    + 'object, and, inside one package, a `secret` or `password` column. Two values in a reference column, or in '
    + 'such a masked column, still rewrite the row on every load, so keep one. Repeated keys in one '
    + '`ignore` dataset are not judged. Stored seeds are not rewritten. Rows earlier loads duplicated are data, not '
    + 'metadata, and are left as they are: delete the extra row by hand.',
  acceptanceCriteria:
    'os validate reports no `seed-record-key-repeated`; after two restarts over the same database, with every package '
    + 'the environment uses installed, each seeded object holds one row per key, each clashing column holds the value '
    + 'you chose, and neither the seed load result nor the boot log carries a repeated-key or clashing-value refusal.',
  relevantWhen: { kind: 'stack-declares', keys: ['data'] },
};
