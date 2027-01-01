---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the condition builder of an assignment rule speaks the console's language

Clause-②: no
Metadata-protocol: none

- In Setup, the condition builder of an assignment rule spoke English and Chinese only. Its operators, joins, buttons, placeholders, hints and the names a screen reader reads now follow the console language, in all eleven languages, and so do the expression editor's own messages. Studio keeps English and Chinese.
- An empty "Open Work" used to say "Always — no condition". Beside "Least loaded" it now says that a condition is required. An empty "Condition" still says that the rule always applies.
