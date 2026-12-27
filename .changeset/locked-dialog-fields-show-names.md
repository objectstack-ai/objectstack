---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
---

fix(ui): a locked field in an action dialog shows its value, a lookup by the record's name

Clause-②: no
Metadata-protocol: none

An action param with `carryOver: true` was drawn as a folded block: the reader had to open it, and a lookup then showed the record's id. It now reads as a read-only field, with the value on the row and a lock beside it.

- A lookup or master-detail shows the name of the record. A record the person may not read, and one whose read failed, are said in the words other read-only lookups use. The id is not shown.
- A number, amount, percent, date, choice or short text shows formatted. A long word wraps in the row, and a quantity names its unit when the dialog holds it.
- JSON, text of more than one line and text over 120 characters stay folded under the label.
- The sentence about carrying the value over is gone. The lock reads "Read-only" to assistive technology.

The value is still sent exactly as the record holds it, and still cannot be edited in the dialog. No key is added to or removed from the language packs: `actionDialog.carryOverHint` keeps its name and now reads "Read-only".

The liveness ledger shipped with `@objectstack/spec` names the console's new reader of `carryOver`. Its verdict stays `live`.
