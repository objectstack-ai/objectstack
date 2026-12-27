---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says where a field on Users and Organizations is added, and where it is refused

Clause-②: no
Metadata-protocol: none

Rule 3 of `objectstack-data` and the Object Extension Model reference said that a kernel object is never extended and that the data belongs in an object of your own with a lookup. That is true of an `object_extension` item saved at runtime (Studio, MCP, a paired `.custom` package) and it stays written. It was not true of a project's code: `defineStack({ objectExtensions })` adds fields to `sys_user` and `sys_organization`, and their values are saved.

- **`SKILL.md`, rule 3.** In Studio, over MCP and from a paired `.custom` package a kernel object is still refused, and the way there is still a lookup from an object of your own. In code, extend `sys_user`, with plain field names (no `__c`).
- **`references/examples-objects.md`.** The paragraph names the two objects, says to keep the added fields optional (a required one is refused, because nobody could sign up), that a value on a user is shared by every organization the person belongs to, and that the person can edit it unless a field permission locks it, and carries one example that is type-checked against `@objectstack/spec`.

Both files stay within their size limits; the new text is paid for inside the two edited passages. Nothing an author can write changes.
