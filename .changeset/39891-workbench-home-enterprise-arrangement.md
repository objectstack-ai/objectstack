---
'@object-ui/app-shell': patch
---

feat(console): an enterprise arranges its own workbench home, its own blocks included

Clause-②: no
Metadata-protocol: none

An enterprise arranges its own workbench home by overriding the page `workbench_home` in the workbench's paired `.custom` package (ADR-0146): it reorders the blocks, leaves some out, and now gates a block per person. The home evaluates each block's `visibleWhen`, the page component's existing show predicate, against the console's predicate scope, so `'sales_rep' in current_user.positions` draws that block for holders of that position only. A predicate that cannot be evaluated hides its block and is reported once in the browser console, as a page component's predicate is.

The override may also add blocks of its own: any page component, such as an announcement (`element:text`), a KPI (`element:number`) or a link (`element:button`), which the home draws where the page writes it, through the same renderer as any page, with its own `visibleWhen`.

Before, the home read only each block's type: it drew every workbench block whatever `visibleWhen` the page wrote, and drew nothing at all for any other component. No metadata key changed. Nothing to migrate.
