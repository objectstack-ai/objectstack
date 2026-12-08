---
'@objectstack/spec': patch
---

docs(spec): the `pair-validation-rule-suffix` upgrade notice names the stored pass that renames each stored rule

Clause-②: no
Metadata-protocol: none

Who sees it: an operator or agent reading the protocol-19 upgrade notice `pair-validation-rule-suffix` (`os migrate meta`, the generated upgrade guide).

The notice told the upgrader that renaming a stored unsuffixed validation rule of a `.custom` package's object extension was the row owner's to do by hand. `os migrate meta --stored --apply` now makes that rename (`NAME` → `NAME__c`), so the notice's prescription and reason say so, and say that only two cases are left to the author, each as a TODO: a rule already ending in `__c` that a package ships, and a rule whose `NAME__c` a package rule or another rule of the same extension already carries. What the notice lists, and what the doors refuse, is unchanged.
