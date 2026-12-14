---
'@objectstack/skills': patch
---

docs(skills): the objectstack-i18n key map says `options` is required on a picklist translation

Clause-②: no
Metadata-protocol: none

`skills/objectstack-i18n/SKILL.md`, the key map's picklist row: `picklists.{picklist}: label, description, options.{value}` gains `(options required, {} if none)`. The contract refuses a picklist entry that carries `label` or `description` alone (`invalid_type` at `picklists.{picklist}.options`) and accepts `options: {}`; the skill listed `options.{value}` beside the two optional keys with no word that it must be present, so an agent translating only a list's name was refused and had to guess why. The file does not grow: four sentences elsewhere in it are reworded shorter with their meaning kept. One eval case in `evals/bundles-locales-coverage.json` grades the label-only answer.
