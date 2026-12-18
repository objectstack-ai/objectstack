---
'@objectstack/metadata-protocol': minor
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(metadata-protocol,lint)!: a record of an upsert or update seed that repeats the key of an earlier record of its dataset is refused, at load and at publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered seed-key-repeated-record-refused -->

Two records of one `upsert` seed dataset with the same value for every field of the dataset's `externalId` (`name` when it names none) used to load as two rows for one key, reported as a success. The load reads the object's rows once, before the dataset, so both records found nothing and both were inserted. Every later boot, install, upgrade or publish then wrote both records over the one row the key finds, so its values flipped between the two records and every replay wrote a row. An `update` dataset wrote both records over that row on every load.

- **The load.** In `upsert` and `update` datasets the seed load keeps the first record of a key and refuses each later one before anything of it is written, in a dry run too. The load result carries one error per refused record, naming the object, both record indexes, the key and its value, and the boot log says it once per dataset. Every other record loads. An unchanged replay of such a seed writes nothing. The key is read as authored, as the blank-key refusal reads it.
- **The publish door and the CLI.** A new gating author-time rule, `seed-record-key-repeated`, refuses an `upsert` or `update` seed whose records repeat a key when it is published through the runtime door, and `os validate`, `os build` and `os lint` report it. It compares each key field's literal value as text, so `1` and `'1'` are one key. A blank key field, or a key that holds an expression or a file reference, is left to the load. `os explain seed-record-key-repeated` describes it.
- **`ignore` is unchanged.** An `ignore` dataset (the default mode) never writes a row it matched, so two records with one key still land as two rows and every replay leaves both alone. Neither the load nor the rule judges it.

Stored seeds are not rewritten or refused at boot. Rows that earlier loads duplicated are data, not metadata, and stay as they are: delete the extra row by hand.

Fix: remove one of the two records, or give the later one a key value of its own. When the records are meant to be different rows, key the dataset on a field, or a list of fields, whose values differ.
