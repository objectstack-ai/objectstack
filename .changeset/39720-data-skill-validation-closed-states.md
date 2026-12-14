---
'@objectstack/skills': patch
---

fix(skills): objectstack-data teaches option values in validation conditions, the `__c` name of a customer rule on an installed package's object, and `closedStates`

Clause-②: no
Metadata-protocol: none

Three things `objectstack-data` did not say, each already enforced by the platform:

- **`rules/validation.md`, Expression Syntax.** A validation condition compares a choice field with its option `value`. A label is refused by `os validate` and at publish (`validation-condition-option-label`), and a stored rule that compares one blocks the object's next publish until the value is written or the rule is switched off with `active: false`.
- **`rules/validation.md`, Validation Properties.** A validation rule that a `.custom` package adds to an installed package's object ends in `__c` and never takes a package rule's name. The package's rule keeps running, and save, publish, `os validate` and `os build` refuse either mistake.
- **`rules/validation.md`, Closing a Record.** The object key `closedStates`: the declaration, the `409 RECORD_LOCKED` refusal, the field and value rules, lines closed with their master, what a system context still writes and how a document is reopened, the write order, and that publishing a declaration closes stored records at once. `SKILL.md` points at it.

Nothing an author can write changes. The bundle's eval cases are not shipped.
