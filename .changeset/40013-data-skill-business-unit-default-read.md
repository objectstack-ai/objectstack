---
'@objectstack/skills': patch
---

fix(skills): objectstack-data says an app's permission set does not grant `sys_business_unit`

Clause-②: no
Metadata-protocol: none

`rules/security.md` of `objectstack-data` now states that internal members of an organization read that organization's business units by default, read only, and that no app permission set grants the table. The platform's member baseline carries that read, so an app that grants the table adds nothing; who reads it is the platform's default and not an app's decision.

Two restatements in the same file pay for the sentence (the intro line above the first example, and the long form of the "Recipe" label under the platform-global heading), so the file's token count does not grow. Nothing an author can write changes.
