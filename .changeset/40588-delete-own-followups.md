---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(security): follow-ups of `allowDeleteOwn`: what the access preview lists, how it says it, and how the object's driver is found

Clause-②: yes (widening)
Metadata-protocol: none

- **The access preview.** It left out some changes to `allowDeleteOwn`. It lists them now.
- **Its words.** What reaches a person's own records only is said in a part of its own, in all eleven languages: "delete Quote records they own (line items included)", 「删除自己负责的报价单（连同明细）」, and "restore Quote records they deleted". Beside other verbs in one list it read as if they stopped at the person's own records too. The words are the keys `impact.deleteOwn` and `impact.restoreOwn` of the access overview; they replace `impact.cell.allowDeleteOwn` and `impact.cell.allowRestoreOwnDeleted`, which no release carried.
- **A legacy `namespace__name` object.** Whether the object's driver can delete by a condition is now asked by the storage name, the name the delete itself is routed by. A `datasourceMapping` rule that matches one spelling and not the other no longer gives the two questions different drivers.

Nothing to migrate.
