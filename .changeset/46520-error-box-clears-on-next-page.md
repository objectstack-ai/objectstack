---
'@object-ui/app-shell': patch
---

fix(console): the error box of a failed page no longer stays when the person opens another page

Clause-②: no
Metadata-protocol: none

When a page failed, "Something went wrong" stayed in place of every page opened after it, until the person refreshed or pressed Try Again on a page that worked. Opening another page now clears it and draws that page. The page that failed still shows the box, and a change of filter or tab on it does not clear it.
