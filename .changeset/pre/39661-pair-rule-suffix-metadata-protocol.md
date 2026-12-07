---
'@objectstack/metadata-protocol': minor
---

feat(metadata-protocol)!: the `object_extension` save door refuses a `.custom` package's validation rule under a package rule's name, or without the `__c` suffix

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered pair-validation-rule-suffix -->

**BREAKING** for a caller saving, publishing or restoring an `object_extension` item into a `.custom` package (Studio, `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, the MCP and AI draft doors): a validation rule whose name is the name of a rule another package ships for the target, or does not end in `__c`, answered 200; it now answers `400 VALIDATION_ERROR`, one issue per rule at `validations[N].name`, the sentence naming the rule and the fix. An extension of the `.custom` package's own object, and any package that is not `.custom`, are not judged. The judge is exported as `judgePairValidationRuleNames` (with `pairValidationRuleNameRefusalError`), the one `os validate` and `os build` ask.

**Migration (FROM → TO):** a validation rule a `.custom` package's object extension adds, FROM `NAME` TO `NAME__c` (`credit_check` → `credit_check__c`); a rule already ending in `__c` that a package also ships takes another name of its own ending in `__c`; a rule whose only purpose was to switch off or reword a package rule is deleted (a customer rule never replaces or switches off a package rule). Rename it in Studio's Validations tab or through `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, then publish. The upgrade notice is `pair-validation-rule-suffix` (`os migrate meta`).
