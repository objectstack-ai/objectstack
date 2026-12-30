---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-form': patch
'@object-ui/core': patch
---

fix(ui): the import wizard's recent imports show Undo and Cancel on a phone

Clause-②: no
Metadata-protocol: none

- **Import wizard, recent imports.** Below 768 px the list no longer needs a sideways scroll: each import is a block with its status and its "Undo import" or "Cancel import" on the first line, its result on a full line, and its row count and time below. The table on a wider screen is unchanged.
- **Record forms.** The rule that tells which blanks an insert stores as empty reads the shared list of credential field types instead of a copy of its own. Both lists name the same two types, so nothing changes for a person.
- **Licence header.** Two files of `@object-ui/core` name the Apache License 2.0 in their header, as every other file does.
