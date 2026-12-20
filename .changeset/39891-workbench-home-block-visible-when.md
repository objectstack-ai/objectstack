---
'@object-ui/app-shell': patch
---

feat(console): the workbench home draws each block only where its `visibleWhen` holds

Clause-②: no
Metadata-protocol: none

An enterprise arranges its own workbench home by overriding the page `workbench_home` in the workbench's paired `.custom` package (ADR-0146): it reorders the blocks, leaves some out, and now gates a block per person. The home evaluates each block's `visibleWhen`, the page component's existing show predicate, against the console's predicate scope, so `'sales_rep' in current_user.positions` draws that block for holders of that position only. A predicate that cannot be evaluated hides its block and is reported once in the browser console, as a page component's predicate is.

Before, the home read only each block's type and drew every block it knew, whatever `visibleWhen` the page wrote. No metadata key changed. Nothing to migrate.
