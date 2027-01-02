---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@objectstack/platform-objects": patch
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

feat(spec): the name and description of a sharing rule an app declares can be translated

A translation bundle takes `sharingRules.<name>.label` and `.description`, beside `permissions`. Setup's list of the rules apps ship, its Clone dialog and the source of a record share show them in the language of the person who reads them; before, the author's text was shown in every language. The platform's own rule, `sys_task_assignee`, is translated into every language the platform ships. A rule an administrator creates in Setup keeps the name they typed.

`os i18n extract` writes the entries and `os i18n check` reports the missing ones. A key that names no sharing rule the stack declares is an error, also when another package or the platform declares that rule.

An app that declares sharing rules and checks its translations strictly has new missing entries. To fill them in, run `os i18n extract`, or add `sharingRules.<name>.label` and `.description` for each declared rule to every translated language. Nothing else to do.

Clause-②: yes (widening)
Metadata-protocol: added
