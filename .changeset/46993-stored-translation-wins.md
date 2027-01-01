---
"@objectstack/spec": minor
"@objectstack/core": patch
"@objectstack/service-i18n": patch
"@objectstack/metadata-protocol": patch
"@objectstack/objectql": patch
"@objectstack/rest": patch
---

fix(i18n): a translation a company stored is shown instead of the label it changed

Clause-②: yes (widening)
Metadata-protocol: semantic

A company renames a field of an installed app to `Full name` and stores `姓名` as its Chinese name. The server answered `Full name` to every reader, Chinese ones too: in the object it serves, in the error for an empty field, in the header of an exported file. Now a reader of Chinese gets `姓名`, and every other reader `Full name`.

| The field was renamed, and for the reader's language | Before | Now |
|---|---|---|
| nothing is stored | the new name | the new name |
| the package ships a translation of the old name | the new name | the new name |
| an installed package gave the new name and ships its translation, and nothing is stored | that package's translation | that package's translation |
| an installed package gave the new name, and a translation is stored in the environment | **that package's translation, or the new name where it ships none** | the stored translation |
| the company gave the new name, and a translation is stored in the environment | **the new name** | the stored translation |
| it is the language the object is written in | the new name | the new name |

The same holds for the other changed texts of an object: its own name and description, a field's help, an option, a list view, a related list and the message of a validation rule. The error for a rejected write and the rule served with the object show one sentence.

An object that was read in Chinese and saved back keeps `Full name` as its name. The translation is not written in its place.

**What to do after the upgrade.** A translation that was stored before a later rename is shown again, for it is stored for that field, not for one wording. Where a renamed text now reads as an older name in some language, change the name in App Studio in that language, or delete the text from the `translation` item that holds it.

**For code that provides the `i18n` service.** `II18nService` has a new optional method, `getAuthoredTranslations(locale)`: the stored translations of one language, without the shipped ones. Both engines of the platform have it. With a service that lacks it, a changed label is shown as written in every language, as before.
