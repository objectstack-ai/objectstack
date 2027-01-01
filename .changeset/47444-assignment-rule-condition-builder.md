---
"@object-ui/app-shell": patch
"@object-ui/components": patch
"@object-ui/i18n": patch
"@object-ui/cli": patch
"@objectstack/plugin-sharing": patch
---

feat(console): the condition of an assignment rule is built by picking fields

Clause-②: no
Metadata-protocol: none

Setup → Assignment Rules: an administrator builds a rule's condition, and what counts as open work, by picking a field of the rule's object, a comparison and a value. The expression can still be written as text, and a stored one opens unchanged. When the rule moves to another object, the condition stays and the form names the fields that object does not have.
