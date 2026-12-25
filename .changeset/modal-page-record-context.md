---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(app-shell): a page opened by a `type: 'modal'` action is told which record it was opened from

Clause-②: yes (widening)
Metadata-protocol: none

A `kind: 'react'` page now has `recordContext` in its scope: `{ objectName, recordId }` of the record the action was pressed on, or `null` when it was opened from no record (the navigation, a dashboard, a list's toolbar). It holds no field values; the page reads the record through `useAdapter`. The answer comes from the pressed record and never from the address, so it is the same on the record's own page, in a drawer, in the inbox and on a row. A page that it opens in turn gets the same record. An action on a related list's row, or on a block bound to a record of its own, answers that record and not the page's.

Before, such a page was told nothing and could only read the address, which each place writes differently and which names the message in the inbox.

A page source that declares its own top-level `recordContext` outside the component must rename it, as with every other name in the page's scope.
