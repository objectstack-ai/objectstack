---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@objectstack/service-knowledge": minor
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

feat(spec): a knowledge source's name and description can be translated

A translation bundle takes `knowledgeSources.<name>.label` and `.description`, beside `queues`. The served knowledge source, and its name in Setup's Knowledge Sync Status list, read in the language of the person who opens them; before, the author's text was shown in every language. `os i18n extract` writes the entries, `os i18n check` reports the missing ones, and a key that names no declared source is refused like any other.

An app that ships a knowledge source and checks its translations strictly has new entries to fill in. Nothing else to do.

Clause-②: yes (widening)
Metadata-protocol: added
