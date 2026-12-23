---
'@objectstack/service-settings': patch
---

fix(service-settings): a blank already stored for a setting that declares a `valueDomain` reads as unset

Clause-②: no
Metadata-protocol: none

Saving an empty value for a setting whose key declares a `valueDomain` (the shipped ones are `localization.timezone`, `localization.default_country`, `localization.currency` and `company.country`) is already refused, but a row saved before that refusal still answered as the effective value: the settings page showed an override over an empty field while the runtime used the default. Such a stored blank, whitespace-only included, now reads as unset, so the next rung answers and finally the default, with `source: 'default'`. Its `cascadeChain` entry stays, holding `null`, as a cleared row's does, and a lock on the row still counts. No stored row is rewritten, and nothing has to be migrated. A key with no `valueDomain` still reads a stored `""` as its value.
