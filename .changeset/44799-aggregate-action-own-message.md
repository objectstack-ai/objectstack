---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/plugin-grid': patch
---

fix(grid): an action run once for all selected rows shows its own success message (#44799)

Clause-②: yes (widening)
Metadata-protocol: none

An `execution: 'aggregate'` action whose answer has no `succeeded` or `failed` list ended on "Succeeded 2 / 2", and the message the action wrote was lost. The result step now shows the message the same action shows on one record (`toast.answerPath`, `outcomeMessages`, `successMessage`), in the selected language, and a declared `resultDialog` opens. An answer that reports each record keeps its counts, with the message under them. An action with neither a message nor a dialog keeps the count.

`ActionContext.reportsSuccess` asks the runner to hand the composed message back as `ActionResult.successReport` instead of showing it as a toast.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key changes; existing metadata shows more than before -->
