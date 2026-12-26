---
"@object-ui/app-shell": patch
"@object-ui/components": patch
---

A page opened from an action (`type: 'modal'`) shows its title once.

A `kind: 'react'` or `kind: 'html'` page drew its own large title under the title of the dialog it opened in. The dialog, side sheet or bottom sheet that draws the title now says so, and the page inside draws none. A container with no title still leaves the title to the page, and the title a source page draws on a phone is unchanged.

Clause-②: no
Metadata-protocol: none
