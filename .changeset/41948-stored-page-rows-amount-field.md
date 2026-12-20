---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata': patch
---

fix(spec,metadata-protocol,metadata): a stored master-detail page entry gets the column it summed when its child object is a stored row

Clause-②: yes (widening)
Metadata-protocol: none

A page saved before protocol 19 whose `object-master-detail-form` detail entry saves a parent total (`totalField`) and names no `amountField` is converted at read by the `master-detail-amount-field-defaulted` conversion, which writes the child column the form summed. That column is read off the child object's relationship field (its `inlineAmountField`, else `amount`), and a stored page row used to be converted alone, with no object in sight. So on a deployment every such entry stayed a TODO, the form warned that no `amountField` is set, and the parent total stopped being written after the upgrade.

The boot read, the metadata loader's page list and `os migrate meta --stored` now convert stored page rows together with the stored object and `object_extension` rows of the same state. An entry whose child object is one of those rows, and whose relationship field the rows prove, is served with that column as its `amountField`, and `os migrate meta --stored --apply` writes it into the page row. An entry whose child is not a stored row (a code-defined object, or one stored only as a draft beside an active page), whose relationship field cannot be named, or whose relationship a stored extension of the child adds or replaces still keeps its TODO: set `amountField` on it yourself. So does an entry beside two object rows of the child's or the parent's name in the state, and the boot read and `os migrate meta --stored` read no stored object row the runtime does not serve (a stored row of an object a code package ships) beside a page. So does an entry whose child's relationship field declares no `inlineAmountField` while the child row declares no `amount` field: the column `amount` is written for it only where the child row declares that field. A stored child edited in Studio after the upgrade, or rewritten by the stored pass's own object rewrite (`os migrate meta --stored --apply --type object`) where its parent is not a stored row or places no list of it, can have lost its `inlineAmountField` (each reads the child row alone and drops the key, #42392), so a missing key at rest does not prove that `amount` was summed. The rule holds wherever metadata is read at rest, so a built artifact from before protocol 19 replayed at load is read the same way: there such an entry is left for the author instead of being given `amount`.

Where the child's relationship field no longer declares `inlineAmountField` because the value already sits on the parent's placing field group as `amountField` (the 19.1 move), the conversion now writes that group's `amountField`, which is the column the form sums for such an entry. Where the group and the relationship field both declare one, the group's is written, as the 19.1 move keeps it. A lone empty `amountField` (no `totalField`) on such an entry is now kept and reported as a TODO where the placing group declares an `amountField`, instead of being deleted: deleting it would start a running total the form never drew.

To persist the columns, run the whole stored pass, `os migrate meta --stored --apply` with pages included, before any edit or rewrite of the child objects: a Studio edit of a child object, or `os migrate meta --stored --apply --type object` run first, saves it without the `inlineAmountField` the column is read from. Do not re-save such a page in Studio first either: Studio reads the page alone and cannot name the column for you.

The stored pass also adds `objectExtensions` beside `objects` to the `beside` option of `applyConversionsToStoredItems` (`StoredBatchConversionOptions`), the stored `object_extension` rows a page batch reads.
