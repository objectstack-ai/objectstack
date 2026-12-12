---
'@objectstack/skills': patch
---

docs(skills): the skills name "Save as new", the picklist_extension pair item and the package PATCH body keys

Clause-②: no
Metadata-protocol: none

Three corrections to the published skills, text only.

- The objectstack-automation and objectstack-platform skills called Studio's copy action "new similar". Studio, the server's refusals and the docs name it "Save as new"; the skills and the two eval cases that assert the name now do too.
- `skills/objectstack-data/references/examples-objects.md`, § Object Extension Model: a customer adds a value to an installed package's shared option list with a `picklist_extension` item of the package's paired `.custom` package, stored under the list's name. Every value it adds ends in `__c`, and an unsuffixed value is refused `400 VALIDATION_ERROR` at its `options.N.value`. The skill taught neither, so an agent asked to add a value edited the package's list or wrote an unsuffixed value and was refused.
- `skills/objectstack-platform/SKILL.md` trap 2 and `references/bootstrap.md` § Customizing an installed package: `PATCH /api/v1/packages/:id` reads `name`, `description`, `version` and `dependencies` (flat or all under `manifest`) and refuses any other body key `400 VALIDATION_ERROR`; a package's metadata is saved as items through `PUT /api/v1/meta/:type/:name?package=ID`.
