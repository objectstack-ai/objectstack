---
'@objectstack/core': patch
'@objectstack/rest': patch
'@object-ui/plugin-grid': patch
---

fix(core)!: an import no longer reads "0,755" as 755

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or published type changes and no stored row is converted; what narrows is which text an import cell may spell a number with -->

**BREAKING** for a file whose text cells write a comma after a leading zero, shipped as `patch`: no key an author writes changes.

A comma in a number cell groups thousands, and a group of thousands never begins with 0. `0,755`, `-0,755`, `00,755` and `012,345` were read as 755, -755, 755 and 12345, so a sheet with decimal commas stored a thousand times too much and nothing said so. Such a cell is now refused with `invalid_number`, as `12,5` already was. This holds for number, currency and percent fields, for an amount beside a unit or currency code, and for a number used as a match key or an `id`, on the dry run and on the import. The wizard's preview marks the same cells, and the import template's instructions say so.

Unchanged: `1,250` is read as 1250, and a cell the spreadsheet stores as a number is read as that number.

Fix: write `0.755` for a decimal, or `755` and `12345` without the leading zero.
