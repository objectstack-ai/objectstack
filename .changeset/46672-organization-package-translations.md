---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cloud-connection': patch
'@objectstack/core': patch
'@object-ui/app-shell': patch
---

feat(spec,metadata-protocol,app-shell): the organization customization package takes the translations of Users and Organizations

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill lists the types this package takes; `content/docs/data-modeling/object-extensions.mdx` and `content/docs/ui/translations.mdx` carry the rule and are updated here

A field that the platform ships on Users or Organizations, renamed in Studio in a language other than the deployment's source language, is now saved as that language's translation. Readers of that language see the new name on lists, record pages and forms, and every other language keeps the name it had. Before, the new name was stored as the field's own text: readers of the source language saw it, and readers of the language it was typed in did not. A name typed in the source language is the field's own text, as before, unless Studio shows a translation in that language: the edit is then that translation, as on an installed app's object.

`com.objectstack.organization-customization` takes `translation` items for this. Its row serves `translation` in `admittedTypes`.

- **Only Users and Organizations.** Under `objects` an item may hold `sys_user` and `sys_organization`, with any key inside them: the object's own name, its fields and their options. Any other object, and any group beside `objects`, is refused `422 WRITABLE_PACKAGE_REQUIRED` (`422 VALIDATION_ERROR` at an install), and the sentence names those keys. Every door that takes the body asks: a save, a draft save, a publish, a move-in, a rollback, a commit revert and an install.
- **Undo, export and install carry it.** An install of the package's export writes its translations under the names Studio uses for a rename (`sys_user_fields_zh_cn`), so a name in the file replaces the one the target holds under that item name. A name held in an item that sorts later, such as `zh_cn`, still wins. An item is saved whole over the held one: the answer names each text the file does not carry in `replacedTexts`, with a sentence in `replacedTextsNote`, as it names a removed field in `replacedFields`.
- **Which of two published translations wins** when both translate one key for one locale: they are merged in the order of their item names, and the later name wins, whichever package holds it. Two items of the same name in two packages had no fixed order; they now go by their package ids, the later one winning.

New names: `strayOrganizationTranslationKeys` (`@objectstack/spec/kernel`) answers the keys of a translation that this package does not take. `organizationCustomizationTypeRefusalMessage` takes the item's body as an optional last argument.

No stored name is converted. A name typed before this change in another language is still the field's own text. To move it, take two steps: save the name again in that language, then open the field in the source language and put its own name right. Until the second step, readers of the source language see the old name.
