---
'@objectstack/skills': patch
---

docs(skills): the objectstack-i18n key map names `description` on a picklist translation

Clause-②: no
Metadata-protocol: none

`skills/objectstack-i18n/SKILL.md`, one line of the key map: `picklists.{picklist}: label, options.{value}` becomes `picklists.{picklist}: label, description, options.{value}`. The contract declares `picklists.{picklist}.description`, the translated text of the picklist's own `description`; the skill listed `label` and the option labels alone, so an agent authoring a bundle left that string in the source language.
