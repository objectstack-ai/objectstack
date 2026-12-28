---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/i18n': patch
---

fix(studio): an action pressed in a preview does not run

Clause-②: no
Metadata-protocol: none

An author who pressed a button while drawing a page in Studio really ran its action on the sample record, which is a real one, so a statement could go out to a customer. Now an action of any type (`api`, `flow`, `script`, `url`, `modal`) pressed on the page editor's canvas or in Preview sends nothing, opens nothing and leaves nothing, and the person reads one sentence, in all eleven languages: “Actions run only on the real page, not in this preview.” **Create new** in a lookup field opens through the same route, so it is held too, and so is **Send reminder** in the approvals block. A list page shown in the same editor is not covered yet: its actions still run.

The hold is in `PreviewModeProvider`, which the view, dashboard and page source previews in Studio also draw through: it gives the blocks below it a held copy of the action runner. A block that runs its actions through the runner needs no check of its own, and the editor around a preview keeps running its own actions. On the real page nothing changes.

`ActionRunner` gains `holdForPreview()` and `heldForPreview()`.
