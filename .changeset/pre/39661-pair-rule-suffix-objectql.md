---
'@objectstack/objectql': minor
---

feat(objectql)!: a `.custom` package's validation rule never replaces or switches off a package rule in the registry fold

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered pair-validation-rule-suffix -->

**BREAKING** for a deployment that stored a `.custom` extension rule under a package rule's name: the fold merged it by name as it merges two vendor packages, so it replaced the package's rule, condition included, and `active: false` switched it off; a package version that later shipped a rule under a name the customer had used was replaced the same way. Now the stored copy is left out, the package's rule is enforced, and the boot log names the copy once at `error` (`[pair_validation_rule_name_held]`) with the rename; nothing throws. Between two vendor packages a later package's same-named rule still replaces the earlier one (ADR-0029 D9.2a, unchanged).

**Migration (FROM → TO):** a validation rule a `.custom` package's object extension adds, FROM `NAME` TO `NAME__c` (`credit_check` → `credit_check__c`); a rule already ending in `__c` that a package also ships takes another name of its own ending in `__c`; a rule whose only purpose was to switch off or reword a package rule is deleted (a customer rule never replaces or switches off a package rule). Rename it in Studio's Validations tab or through `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, then publish. The upgrade notice is `pair-validation-rule-suffix` (`os migrate meta`).
