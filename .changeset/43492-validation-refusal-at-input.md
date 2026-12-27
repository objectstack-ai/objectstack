---
'@object-ui/app-shell': patch
---

fix(studio): a Save refused over a validation rule's branch, pattern or JSON schema shows the reason at that input

Clause-②: no
Metadata-protocol: none

In Studio's Validations, a refusal of a rule's condition was shown under the condition, while a refusal inside a conditional rule's "Then" or "Otherwise" rule, of a format rule's pattern or of a JSON schema was only in the strip at the top of the page, which names the rule. Each is now also shown under its own input, for a Save that was refused and for a pending draft that Publish would refuse, and goes away once that input is edited.
