---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

Duplicating a package names each unique rule that is not in force in the copy

Clause-②: yes
Metadata-protocol: none

A copy can be written over an object that holds records already: a second copy over the first one, or a table that an earlier package left behind. Where those records repeat a value the copy declares unique, the database cannot build the index, so the rule is stored and further repeats are accepted. The answer of `POST /api/v1/packages/:id/duplicate` did not say so.

It now has one entry per such rule in `notes`, with the new code `unique_rule_not_in_force` and a `uniqueRule` (the field and its label where the rule is on one field, and a sentence that gives counts, never a value). Correct the repeated records, then save the item again: the rule is then in force. The copy itself is made as before. A client that reads `notes` by code ignores the new one.

`@objectstack/metadata-protocol` exports `withUniqueRuleNotes`, which adds these entries to the answer of `duplicatePackage`; the route calls it.
