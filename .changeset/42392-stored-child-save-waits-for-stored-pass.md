---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a save over a stored child object that still carries keys only the stored pass can place is refused until the pass has run

Clause-②: no
Metadata-protocol: none

After the 19.1 upgrade, a stored child object row can still carry a relationship field's `relatedListColumns`, `inlineEdit`, `inlineColumns`, `inlineAmountField`, `relatedListTitle` or `inlineTitle`. Those values belong on another row: the parent's placing field group or related list, and a stored master-detail page reads the child's `inlineAmountField` for the column it summed. Only `os migrate meta --stored --apply`, which reads the rows together, can place them. A read of the child alone (the `/meta` item read that Studio's object editor saves from) drops them, so a Studio save of the child stored the row without them, and the pass that ran after it had nothing to move: the parent's group lost its grid and its total, and a page beside the child was converted to sum `amount`.

The metadata save door now refuses such a save, `409 RESOURCE_CONFLICT`, naming each key (`error.details.paths`) and the remedy: run `os migrate meta --stored --apply` over every type (no `--type`) first, then save again. A draft save is judged with the active row it replaces on publish. The stored row is left as it was, so the pass still places its values. A relationship to the row's own object, a key on a field that is not a relationship, and a `relatedListColumns` the pass deletes too (columns equal to the child's `highlightFields` led by its name field, or a relationship that derives no list) are not refused: the read converts those as the pass does. A key whose parent is not a stored row (a code-defined object) is refused too, although the pass then only deletes it: the save waits for that pass. The stored pass's own saves are not refused.

The warning a one-row read prints for a stored object row the save door refuses over now names the keys and says to run the whole pass before any edit of the row, on every notice of that row, instead of "re-save it (Studio edit → save, …)". A one-row read of a stored translation row carrying a relationship title string says the same, without claiming a refusal: where the string moves is read off the object rows. Every other notice keeps "re-save it": a key on a field that is not a relationship, a self-relationship, and an `object_extension` row, whose relationship keys the pass deletes as the one-row read does, since the pass converts that row alone too. The boot read's warnings for a move between two rows say to run the pass over every type.
