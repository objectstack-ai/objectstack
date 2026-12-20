---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata': patch
---

fix(spec,metadata-protocol,metadata): a stored master-detail page entry gets the column it summed when its child object is a stored row

Clause-②: no
Metadata-protocol: none

A page saved before protocol 19 whose `object-master-detail-form` detail entry saves a parent total (`totalField`) and names no `amountField` is converted at read by the `master-detail-amount-field-defaulted` conversion, which writes the child column the form summed. That column is read off the child object's relationship field (its `inlineAmountField`, else `amount`), and a stored page row used to be converted alone, with no object in sight. So on a deployment every such entry stayed a TODO, the form warned that no `amountField` is set, and the parent total stopped being written after the upgrade.

The boot read, the metadata loader's page list and `os migrate meta --stored` now convert stored page rows together with the stored object and `object_extension` rows of the same state. An entry whose child object is one of those rows, and whose relationship field the rows prove, is served with that column as its `amountField`, and `os migrate meta --stored --apply` writes it into the page row. An entry whose child is not a stored row (a code-defined object, or one stored only as a draft beside an active page), whose relationship field cannot be named, or whose relationship a stored extension of the child adds or replaces still keeps its TODO: set `amountField` on it yourself.

Where the child's relationship field no longer declares `inlineAmountField` because the value already sits on the parent's placing field group as `amountField` (the 19.1 move), the conversion now writes that group's `amountField`, which is the column the form sums for such an entry.

To persist the columns, run `os migrate meta --stored --apply`. Do not re-save such a page in Studio first: Studio reads the page alone and cannot name the column for you.
