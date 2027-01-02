---
"@object-ui/types": patch
"@object-ui/app-shell": patch
"@object-ui/plugin-grid": patch
"@object-ui/i18n": patch
---

fix(ui): a bulk action whose flow waits for a timer or an approval is no longer counted as succeeded

Clause-②: yes (widening)
Metadata-protocol: none

A bulk action of `type: 'flow'` ended on "Succeeded 2 / 2" when its flow had stopped to wait for an approval or a timer. The result window now counts those records as "Waiting 2", lists them, and says that the flow continues when the wait is over. This holds for an action that runs once per record and for one that runs once for the whole selection (`execution: 'aggregate'`). An aggregate action's own `successMessage`, such as "Submitted for approval", is still shown, beside the counts. Closing the window clears the selection and reads the list again, as it does for a flow that stops at a screen.

A handler tells the grid so with the new optional `ActionResult.waiting`.
