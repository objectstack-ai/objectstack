---
'@object-ui/app-shell': patch
'@objectstack/spec': patch
---

fix(ui): the cross in the corner of an action's result dialog closes it

Pressing the cross did nothing, and neither did Escape: only the button at the bottom closed the dialog. Both now close it as the button does. A click outside still keeps it open, so a stray click does not lose a value that is shown once. The comment on `resultDialog` in the spec says the same; the schema is unchanged.

Clause-②: no
Metadata-protocol: none
