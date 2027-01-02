---
'@objectstack/objectql': minor
'@objectstack/spec': minor
---

fix(objectql)!: a write refuses an address whose country code is no ISO 3166-1 alpha-2 code

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/rules/field-types.md` lists `address` and teaches no value of `countryCode`, and `references/seeds.md` already says that a seed row passes the same field validation as a user's insert

<!-- adr-0087: registered seed-address-country-code-refused -->

**BREAKING** accept-set narrowing of every write of a record: create, update, batch, import, seed, hook and flow. The write answers `400 VALIDATION_FAILED`, with the field code `value_domain` on the address, `{ valueDomain: 'iso_3166_alpha2', part: 'countryCode' }` in `constraint`, and a sentence that names the field, the part and the value. No switch restores the old behaviour. `@objectstack/objectql` takes a `minor`: a seed record is authored metadata, and its values are held to the same rule.

Until now `UK` or `fr` was stored. Where an app copies the code into a field with `valueDomain: 'iso_3166_alpha2'`, every later save of the record was then refused, and the message named that read-only field.

- **Taken:** the officially assigned codes, in capitals, exactly as a `text` field with that `valueDomain` takes them. Nothing is trimmed, upper-cased or guessed from a name. An address without a `countryCode` is accepted as before.
- **Unchanged:** a stored wrong code stays as it is, and holds up no edit that does not change it, also where the update sends the address with that same code. An update of many records by a condition is refused whatever they hold. A `readonly` address written by the system is not judged, as its other limits are not. A restore from the recycle bin puts a record back as it stood.
- **A stored wrong code is not repaired by itself.** A field that copies it still refuses the record until the country is picked again. Cloning such a record is a create, so it is refused until the clone names a right code.
- **Import:** the preview names the same rows as the import. A file that holds `UK` is read with a mapping whose `valueMap` turns it into `GB`.
- **Seed records:** `os validate` and `os build` do not judge an address. The seed load drops the one record, logs the field, and writes the others.
- **Defaults:** a create that takes a field's `defaultValue` is refused when the default holds a wrong code. `os validate` does not name such a default.

Fix: FROM `countryCode: 'UK'` TO `countryCode: 'GB'`, FROM `'fr'` TO `'FR'`, FROM `'USA'` TO `'US'`. A country outside the standard goes into `country` as a name, with no `countryCode`.

`@objectstack/spec`: the sentence in every built-in language. A deployment can override it as `validation.field.address_country_code`.
