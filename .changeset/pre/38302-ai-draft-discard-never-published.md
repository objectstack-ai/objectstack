---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the AI-draft line's discard says it deletes an item that was never published

Clause-②: no
Metadata-protocol: none

Studio's AI-draft line (「放弃 AI 的改动」) titled its discard "go back to the live version" on every item. An item that was never published has no live version, and dropping its draft deletes it. The line now takes a `published` reading from its host and, for an item with none, titles the discard and words the unsaved-edit confirm as a delete (`engine.studio.aiDraft.discardTitleUnpublished`, `engine.studio.aiDraft.discardConfirmUnsavedUnpublished`, en and zh). A host that cannot tell keeps the live-version wording.
