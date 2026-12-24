---
"@objectstack/spec": patch
"@objectstack/core": patch
"@objectstack/rest": patch
---

feat(core): an import cell may name a unit by its name or symbol

Clause-②: yes
Metadata-protocol: none

A unit code column of an import took only the code: `H87` was stored and "piece" was refused, although a lookup column takes a record's name. Now a cell may hold the code, the unit's name or its symbol, and the code is what is stored: "piece" and `H87` store `H87`, "kg" and `KGM` store `KGM`.

- **Names** are read in English and in the importing person's language, without regard to case. An organization's own unit is read by the label the organization gave it.
- **Symbols** are the published ones of the standard units (`STANDARD_UNIT_SYMBOLS`, new in `@objectstack/spec`), in their exact case.
- **A code wins** over a name. A name that fits two units the column can hold is refused, and the row names both codes. The field code is `unit_ambiguous`, new in `FieldErrorCode`.
- The organization's own units are those of the organization the rows are stored under. When the person may not read them (`sys_unit`), the import names no organization, or the host has no `sys_unit`, a cell is a code only, as before: a name could be one of those units.
- Names are read among the units the person may read. A unit of the organization that they may not read, or whose `code` they may not read, is reached by its code only: its label names nothing, and a cell with that text is judged by the other units alone, so it can be read as a standard unit of the same name.
- The dry run and the import give the same answer, and connector pulls follow the same rule.

The write door is unchanged: a record saved through the API still takes a unit code only. The import template's instructions say what the column accepts, and offer a name only where that person's import reads names. When the units cannot be read, they offer codes only.

`@objectstack/core` exports two functions for this: `readImportOrganizationUnits`, which answers the units an import reads names from, or `undefined` when it reads none, and `importUnitName`, a standard unit's name as an import reads it.
