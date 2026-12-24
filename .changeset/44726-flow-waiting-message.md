---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(console): a flow that goes on into a wait is no longer called completed

Clause-②: yes (widening)
Metadata-protocol: none

When a flow paused at a step that opens no screen, such as a timer, a named signal or an approval, the Console showed the "completed" message or the flow's own success message, although the later steps had not run. It now says that the flow is not finished, is waiting, and will continue when the wait is over. This holds when the flow is started and when a screen is answered. The invoking action's own `successMessage` is still shown, in place of that sentence, because its author knows what the click starts ("Submitted for approval"); where that message has no toast of its own, as in a bulk run over the selected records, or with `toast.showOnSuccess: false`, the sentence is shown once instead. The flow's own `successMessage` is not shown. The page still refreshes, and the action's `onSuccess` navigation does not run.

`@object-ui/i18n` gains the key `flowRunner.waiting` in every language pack and the export `activeTranslationResources`.
