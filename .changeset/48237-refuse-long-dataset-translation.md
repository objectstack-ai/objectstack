---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a translated dataset member text is refused where the dataset itself would refuse it

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here

<!-- adr-0087: registered dataset-translation-description-length-judged, dataset-translation-label-synonym-judged -->

**BREAKING** `os validate`, `os lint`, `os build` and the publish of a translation refuse a translated `description` of a dataset's dimension or measure over 500 characters, the limit the description itself already has. The rule is `dataset-translation-description-too-long`, and the publish answers `422 INVALID_METADATA`. Until now such a translation passed every check, and the dataset was then missing in that language.

FROM a translated description of more than 500 characters TO one or two sentences within the limit: shorten the text at `datasets.DATASET.dimensions.MEMBER.description` or `datasets.DATASET.measures.MEMBER.description`. The error names the language, the dataset and the member. What the dataset as a whole covers belongs in `datasets.DATASET.description`, which has no such limit.

**BREAKING** The same checks refuse a translated `label` of a dimension or measure that is another member's synonym in that dataset (`dataset-translation-label-is-synonym`). The dataset schema already refuses this for the label as written; in a translation it passed, and the whole dataset was then missing in that language.

FROM a translated label that is another member's synonym TO another word for the label, or the dataset without that synonym. The error names the language and both members.

At run time such a label is left out now: the next language of the fallback chain is shown, else the label as written, and the dataset keeps answering.

- A bundle that is already published keeps loading. Its next check or publish judges it.
- `@objectstack/lint` exports the rule as `validateDatasetMemberTranslations` and its ids as `DATASET_TRANSLATION_DESCRIPTION_TOO_LONG` and `DATASET_TRANSLATION_LABEL_IS_SYNONYM`.
- `@objectstack/spec/ui` exports the limit as `DATASET_MEMBER_DESCRIPTION_MAX_LENGTH`, and `datasetSynonymHolder`, which names the other member that lists a label as its synonym.
