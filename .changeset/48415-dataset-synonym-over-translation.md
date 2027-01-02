---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

feat(lint): a dataset save says when a new synonym hides a published translation

Clause-②: no
Metadata-protocol: none

Within one dataset a word answers to one member, so a translated label that another member lists as a synonym is not shown. Publishing such a translation is already refused. Adding the synonym afterwards said nothing: the dataset saved, and readers of that language saw another label.

The save or publish of the dataset now answers a warning (`dataset-synonym-hides-translated-label`) that names the synonym, both members and the languages. It is judged against the translations the environment serves, packaged and stored. The save is never refused for it. To fix it, remove the synonym or translate the label with another word.

- The server logs once per process each label it leaves out for this reason, for a clash that no save made, such as a package upgrade that adds the synonym.
- `@objectstack/lint` exports the rule as `validateDatasetSynonymTranslations` and its id as `DATASET_SYNONYM_HIDES_TRANSLATED_LABEL`. `runRuntimeAuthoringRules` takes the catalog as `servedTranslations`.
