---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@object-ui/i18n': patch
---

fix(security): follow-ups of `allowDeleteOwn`: what the access preview lists, how it says it, and how the object's driver is found

Clause-②: no
Metadata-protocol: none

- **The access preview.** It left out some changes to `allowDeleteOwn`. It lists them now.
- **Its words.** The preview says the grant as "delete (lines included) their own", 「连明细一起删除自己负责的」, in all eleven languages, since the detail lines of a record the person owns go with it.
- **A legacy `namespace__name` object.** Whether the object's driver can delete by a condition is now asked by the storage name, the name the delete itself is routed by. A `datasourceMapping` rule that matches one spelling and not the other no longer gives the two questions different drivers.

Nothing to migrate.
