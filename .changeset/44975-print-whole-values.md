---
'@object-ui/app-shell': patch
---

fix(app-shell): a printed detail field prints its whole value

Clause-②: no
Metadata-protocol: none

On screen, a value in a record's detail block that is longer than its cell is one line cut with an ellipsis, and a hover shows the rest. The same cut reached paper, where nothing can show the rest: a contract printed `500 Howard Street, Suite 400, San Fran…` as its billing address. The shared print styles in `@object-ui/app-shell/styles.css` now let the label and the value of every detail field wrap when the page is printed or turned into a PDF: addresses, lookups, e-mail addresses, links, phone numbers, select badges, tags, file names and embedded objects. The screen and the cells of a printed table do not change.
