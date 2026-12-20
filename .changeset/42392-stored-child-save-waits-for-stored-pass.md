---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a save over a stored child object that still carries keys only the stored pass can place is refused until the pass has run

Clause-②: no
Metadata-protocol: none

After the 19.1 upgrade, a stored child object row can still carry a relationship field's `inlineEdit`, `inlineColumns`, `inlineAmountField`, `relatedListTitle` or `inlineTitle`. Those values belong on another row: the parent's placing field group or related list, and a stored master-detail page reads the child's `inlineAmountField` for the column it summed. Only `os migrate meta --stored --apply`, which reads the rows together, can place them. A read of the child alone (the `/meta` item read that Studio's object editor saves from) drops them, so a Studio save of the child stored the row without them, and the pass that ran after it had nothing to move: the parent's group lost its grid and its total, and a page beside the child was converted to sum `amount`.

The metadata save door now refuses such a save, `409 RESOURCE_CONFLICT`, naming each key (`error.details.paths`) and the remedy: run `os migrate meta --stored --apply` over every type (no `--type`) first, then save again. A draft save is judged with the active row it replaces on publish. The stored row is left as it was, so the pass still places its values. A relationship to the row's own object, and a key on a field that is not a relationship, are not refused: the read converts those as the pass does. The stored pass's own saves are not refused.

The warning a one-row read prints for such a key now says to run the whole pass before any edit of the row, instead of "re-save it (Studio edit → save, …)", and the boot read's warnings for a move between two rows say to run the pass over every type.
