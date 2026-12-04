---
'@objectstack/cli': minor
---

feat(cli)!: `os validate` and `os build` refuse a `.custom` package's validation rule under another package's rule name, or without the `__c` suffix

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered pair-validation-rule-suffix -->

**BREAKING** for a project whose `.custom` package's `objectExtensions[].validations` name a rule without the `__c` suffix, or with the name of a rule another package of the artifact ships for the object: `os validate` and `os build` passed it; they now exit 1 with the save door's own sentence, located at `objectExtensions[N].validations[M].name` (prefixed `packages[J].manifest.` in a multi-package artifact), and `os build` writes no artifact.

**Migration (FROM → TO):** a validation rule a `.custom` package's object extension adds, FROM `NAME` TO `NAME__c` (`credit_check` → `credit_check__c`); a rule already ending in `__c` that a package also ships takes another name of its own ending in `__c`; a rule whose only purpose was to switch off or reword a package rule is deleted (a customer rule never replaces or switches off a package rule). Rename it in Studio's Validations tab or through `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, then publish. The upgrade notice is `pair-validation-rule-suffix` (`os migrate meta`).
