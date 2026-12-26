---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-security': patch
'@objectstack/service-analytics': patch
'@objectstack/service-storage': patch
---

fix(i18n): a field or option the customer renamed shows its new name in formulas, mails, analysis and refusals

Clause-②: yes (widening)
Metadata-protocol: none

An administrator renames a field of an installed app, or one of its options, and the app ships a translation of that field. Pages showed the new name; these places kept the translation of the old one, and now show the name the administrator wrote:

- a formula that shows an option's label with `label()`;
- the option label a mail template prints;
- the option names in a dashboard's or report's result;
- the field a refused save names;
- the field a permission refusal names;
- the field named when a file cannot be kept, and the fields on an upload link's page.

A name nobody changed still reads the app's translation, and a reader in the app's own language sees what they saw before. Nothing stored changes, and no reader makes a new database read.

Widened published surface (additive): `@objectstack/spec` exports `objectTranslateOptions` from its `system` entry, the translate options for an object's text with the packaged text it is judged against. A server-side reader that translates an object, field or option label should ask it instead of `itemTranslateOptions`.
