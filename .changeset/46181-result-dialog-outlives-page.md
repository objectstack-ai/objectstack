---
'@object-ui/app-shell': patch
---

fix(ui): an action's result dialog stays when the action also opens another page

Clause-②: no
Metadata-protocol: none

An action can declare a `resultDialog` and its handler can answer `{ redirectUrl, openIn: 'self' }`. Run on a record, that opened the document and showed the result over it. Run on ticked list rows, or on a record page when the answer opens a list, the result was gone at once: the dialog lived in the page that the redirect replaced.

The console shell now holds the dialog above its pages, so the document opens and the result stays until the user closes it, wherever the action was run. Two results that arrive together are shown one after the other, where the second one used to replace the first. A result still open when another person signs in, or when the user signs out, is dropped.
