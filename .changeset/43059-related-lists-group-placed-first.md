---
'@objectstack/spec': patch
---

fix(spec): the `relatedListColumns` conversion writes a parent's `relatedLists` in the order the record page drew its tabs: lists a field group places first

Clause-②: no
Metadata-protocol: none

The conversion `field-related-list-columns-to-parent` (protocol 19.1) writes a `{ list, columns }` entry on a parent that declared no `relatedLists`, or declared `'*'`, with the lists drawn ahead of it named bare and `'*'` after. It named those lists in plain registration order. The record page draws the lists a field group of the parent places (body tables that keep their tab) first, then the others, each half in registration order. So on a parent whose field group places a list, the upgrade moved those tabs from the front to after the other lists, and on a narrow window into "More". The conversion now names the lists in the page's order, so no tab moves. On the showcase account, Invoices and Projects lead again: its `relatedLists` is now `[{ list: 'showcase_invoice', columns }, { list: 'showcase_project', columns }, '*']`.

An app that already ran the conversion (`os migrate meta --from 18 --write`, or the stored pass) is not converted again: the key is gone, so a second run changes nothing. Where a parent has a field group with `relatedList` and the conversion wrote its `relatedLists`, move by hand the entries of the lists those groups place to the front of `relatedLists`, in the order the lists register, ahead of the bare entries the conversion wrote. A bare entry left in front of `'*'` that only names a list `'*'` would draw in the same place can be deleted. A parent with no such field group needs nothing: its order was already right.
