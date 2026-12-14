---
'@objectstack/skills': patch
---

docs(skills): the objectstack-i18n key map says `options` is required on a picklist translation

Clause-②: no
Metadata-protocol: none

`skills/objectstack-i18n/SKILL.md`, one line added under the key map's `picklists.{picklist}` row: `options` is required, written as `options: {}` when no option is translated yet. The contract refuses a picklist entry that carries `label` or `description` alone (`invalid_type` at `picklists.{picklist}.options`); the skill listed `options.{value}` beside the two optional keys with no word that it must be present, so an agent translating only a list's name was refused and had to guess why. One eval case in `evals/bundles-locales-coverage.json` grades the label-only answer.
