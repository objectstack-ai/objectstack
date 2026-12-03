---
'@objectstack/skills': patch
---

docs(skills): the objectstack-data skill names the platform's exchange-rate table and teaches `unitConfig`

Clause-②: no
Metadata-protocol: none

The data skill never said that the platform ships the rate table and the unit vocabulary, so an app built from it alone declared its own exchange-rate object with a conversion hook, and a free-text or picklist unit field. The engine's conversion at write and its unit-code check then never ran for that app. Both facts were only in `objectstack-project`'s platform catalog, which a reader of the data skill does not load.

`skills/objectstack-data/rules/field-types.md`, § Currency: the rates `currencyConfig.homeAmount` converts with are the platform's `sys_exchange_rate`, which an administrator keeps in Setup. An app declares no rate object and no conversion hook. A foreign amount with no rate on or before its `rateDate` is refused with `ERR_EXCHANGE_RATE_MISSING`.

The same file gains § Unit of measure, with one type-checked example of the three shapes of `unitConfig`: `{ unitMode: 'code' }` on a `text` field that holds a unit code with no quantity pointing at it, and on a `number` field `{ unitMode: 'fixed', unit: 'KGM' }` or `{ unitMode: 'record', unitField: 'unit_code' }`, where `unit_code` is a `text` field of the same object with no `unitConfig` or `valueDomain` of its own. `unitMode` has no default. A record stores the unit as a code in exact uppercase: a standard UN/ECE Recommendation 20 code (`H87` for a piece, `KGM`, `XBX` for a box; the table is `STANDARD_UNITS` in `@objectstack/spec/data`), or one the organization adds to the platform's `sys_unit` in Setup, which a `fixed` unit cannot name. The write refuses any other value with `ERR_UNIT_CODE_UNKNOWN` (`pcs`, `kg`, and `C62` or `EA` for a piece), and a quantity beside a blank code with `ERR_UNIT_CODE_REQUIRED`. `unitDimension` limits a `record` or `code` field to the units of one dimension. Free text stored before the declaration is converted with `os migrate unit-codes`. The `text` and `number` rows of the type tables point at the section.

`skills/objectstack-data/SKILL.md`: in the "Where to go" table, the Field Types row now names exchange rates (`sys_exchange_rate`) and units of measure (`unitConfig`). The sentence above the table is gone: the table's "Open first" column header says the same.

Two token ceilings move, each after restating text in the same file was deleted first, by the measured remainder: `rules/field-types.md` from 4200 to 4566 (two parentheticals that repeated the `secret` row and the entry's first trap are cut), and `SKILL.md` from 2224 to 2233 (the sentence above the routing table is cut). The entry file is 8958 bytes.
