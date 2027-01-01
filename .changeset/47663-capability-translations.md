---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

feat(spec): the name and description of a capability an app declares can be translated

A translation bundle takes `capabilities.<name>.label` and `.description`, beside `permissions`. The permission-set and position pages in Setup, the same pages in App Studio and the capability pickers show them in the language of the person who opens them; before, the author's text was shown in every language. `os i18n extract` writes the entries, `os i18n check` reports the missing ones, and a key that names no capability the stack declares is refused like any other. The platform's own capabilities were already translated and stay as they are.

An app that declares capabilities and checks its translations strictly has new entries to fill in. Nothing else to do.

Clause-②: yes (widening)
Metadata-protocol: added
