---
'@object-ui/i18n': patch
---

Remove the five shared-view draft locale keys no code reads any more.

Clause-②: yes (narrowing) — five released translation keys are removed from every locale pack (listed below)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) The removed operands are translation keys in the published i18n catalogues: no packages/spec schema, registered metadata type or ADR-0087 conversion surface names them, and no stored item stops parsing, so there is nothing for objectstack migrate meta to rewrite -->

A shared view's structure is changed under the design mode now (#39377), not saved from the list, so the console no longer reads the old confirm-and-publish texts.

**BREAKING**: released keys are removed. No code in the platform reads them any more.

- `@object-ui/i18n`, every locale: `console.objectView.draft.saveToViewConfirmTitle`, `console.objectView.draft.saveToViewConfirm`, `console.objectView.draft.saveToViewConfirmButton`, `console.objectView.draft.savedForEveryone` and `console.objectView.draft.pendingDraft` (shipped since 19.0.0-next.0).

If a deployment overrides one of the removed keys (in its own i18next resources), that override no longer applies: nothing asks for the key. Remove the override.
