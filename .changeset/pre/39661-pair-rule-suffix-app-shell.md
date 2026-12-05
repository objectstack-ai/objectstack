---
'@object-ui/app-shell': minor
---

feat(studio)!: a customer rule on an installed object is named with the `__c` suffix

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered pair-validation-rule-suffix -->

**BREAKING** for a Studio user adding a validation rule to an installed object: the name Studio mints (`validation_3`) or reads off the message (`too_big`) now ends in `__c` (`validation_3__c`, `too_big__c`), the spelling the extension door requires; a package rule's name stays refused. A rule saved before with an unsuffixed name keeps running, and its extension's next save is refused until it is renamed. A rule saved before under a package rule's name does not run: the Validations tab lists the package's rule as the package's and the customer's copy beside it, named as taken, until it is renamed or deleted.

**Migration (FROM → TO):** a validation rule a `.custom` package's object extension adds, FROM `NAME` TO `NAME__c` (`credit_check` → `credit_check__c`); a rule already ending in `__c` that a package also ships takes another name of its own ending in `__c`; a rule whose only purpose was to switch off or reword a package rule is deleted (a customer rule never replaces or switches off a package rule). Rename it in Studio's Validations tab or through `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, then publish. The upgrade notice is `pair-validation-rule-suffix` (`os migrate meta`).
