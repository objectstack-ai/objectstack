---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): the first-run basics form says why the organization name is empty while the organization still carries the platform's default name

Clause-②: yes (widening)
Metadata-protocol: none

In the administrator's first-run checklist, the 「Organization basics」 form leaves the name field empty while the organization still has the name the platform created it with (「Default Organization」), because that name does not count as the organization's own. Until now nothing said so. The form now draws one line under the field that names the current name and asks for the organization's own; once the organization has a name of its own the field is prefilled with it and the line is not drawn. It is a line under the field, not a placeholder inside it, and it is read with the field by a screen reader. The Save rule is unchanged: the platform's name is still refused with the same sentence, and the row is done only with a real name.

`@object-ui/i18n` adds `console.firstRunChecklist.organizationBasics.defaultNameNote` (interpolating `name`) in all eleven locale packs, so the exported `TranslationKeys` type gains that key.
