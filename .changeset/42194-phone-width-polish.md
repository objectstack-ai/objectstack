---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/console': patch
---

fix(console): four phone-width fixes: the checklist dialog's count, the Studio inspector header, toasts over the page title, and a source page's title

Clause-②: no
Metadata-protocol: none

- The first-run checklist dialog keeps its "N of 4 done" count clear of the dialog's close button below 640px wide. The focused close button's ring used to cover the last letters of the count.
- In Studio, the inspector header (a column's, a field's and the other inspectors that draw their own header) wraps its move-up, move-down and close buttons below the kind badge when the panel is too narrow for both, instead of drawing them over the badge. Below 640px each of those buttons is a 44px touch target.
- On a phone (below 600px wide) a toast now appears at the bottom of the screen, above the bottom bar, instead of at the top, where it covered the top bar and the page title under it, such as a record's name. From 600px up nothing changes. While a right-side drawer is open, toasts still clear the drawer's header as before.
- A source page (`kind: 'html'` or `'react'`) whose type is `record`, or that declares no type, now shows its label as the page title on a phone. It had no title there; from 768px up the console header already showed it, and still does, once. No metadata changed. Nothing to migrate.
