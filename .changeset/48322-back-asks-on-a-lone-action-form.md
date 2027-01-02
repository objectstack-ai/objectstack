---
"@object-ui/app-shell": patch
---

fix(app-shell): the browser's Back no longer leaves the page from a record form opened by itself

Clause-②: no
Metadata-protocol: none

A record form that opens in its own window, such as the one behind *Create new* in a lookup field on a page, held no history entry when no other dialog was under it. Back left the whole page, and what was typed in the form was gone with no question. Back now closes the form and the page stays. With typed input it asks *Discard changes?* first, as the form's close button and Escape do, and *Keep editing* leaves the form and its input as they were.
