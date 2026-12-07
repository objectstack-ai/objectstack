---
'@objectstack/spec': minor
---

feat(spec)!: `EXTENSION_FIELD_SUFFIX` (`__c`) is the one customer suffix for a validation rule a `.custom` package adds too, and the `pair-validation-rule-suffix` upgrade notice is registered

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered pair-validation-rule-suffix -->

**BREAKING** for a customer whose `.custom` package's object extension adds validation rules to another package's object: each rule name now ends in `__c` and may not be the name of a rule a package ships for that object (ruling 7411414171). `EXTENSION_FIELD_SUFFIX` and `isExtensionFieldName` (`@objectstack/spec/data`) are the one spelling of that suffix for extension fields, picklist extension values and these rules; no second constant. The protocol-19 upgrade notice `pair-validation-rule-suffix` lists the change for `os migrate meta`.

**Migration (FROM → TO):** a validation rule a `.custom` package's object extension adds, FROM `NAME` TO `NAME__c` (`credit_check` → `credit_check__c`); a rule already ending in `__c` that a package also ships takes another name of its own ending in `__c`; a rule whose only purpose was to switch off or reword a package rule is deleted (a customer rule never replaces or switches off a package rule). Rename it in Studio's Validations tab or through `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, then publish. The upgrade notice is `pair-validation-rule-suffix` (`os migrate meta`).
