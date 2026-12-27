---
'@objectstack/skills': patch
---

Clause-②: no
Metadata-protocol: none

The `objectstack-ui` skill says how a `kind: 'react'` page opened by a `type: 'modal'` action reads the record it was opened from: `recordContext` in the page's scope is `{ objectName, recordId }`, or `null` when no record was pressed, and the address is never the place to read it. The scope list in `references/react-blocks.md` names it too, and a new case in the `page-data-bindings` eval asks for such a page.

`rules/pages.md` stays at its size. To make room, a few illustrations and connecting words left the page.
