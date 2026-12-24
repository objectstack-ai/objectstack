---
'@objectstack/lint': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` read the texts an object extension's `fieldPatches` write

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects the translation keys of a text an object extension patches onto a base field, and a translator fills them by adding bundle entries, which no metadata migration writes -->

A package that relabels another package's field through `objectExtensions[].fieldPatches` translates the new text itself, under the field's own key (`objects.<target>.fields.<field>.…`). The translation tools never asked for it, so a patched label, help text or option label stayed in the source language in every other locale and no check said so. They now ask for the `label`, the `help` (from `inlineHelpText`) and each option label a patch writes, whether or not the stack defines the target object. For an object the stack does define, the source text extracted under such a key is now the patched one, which is the one readers see.

A patch the registry does not apply gets no key, nor does a patched `placeholder`, which no read translates. A patched `description` is asked for under `help` only where the stack defines the field and the field has no `inlineHelpText`, because then the description is what `help` translates. An extension's own `label` and `pluralLabel` still get no key of their own: the object is served with them as written in every locale.

**BREAKING** for a stack that patches a base field's texts through `objectExtensions` and runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`. The coverage report now expects those texts in every supported locale, so a run that passed before can fail and name the missing keys. The remedy is to add the translations: run `os i18n extract`, then translate the new `objects.<target>.fields.<field>` entries. `os i18n extract --check` fails on bundles generated before the upgrade until you regenerate them by running the same command without `--check`. `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged.
