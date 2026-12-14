---
'@object-ui/app-shell': patch
---

fix(studio): a metadata-form row that declares a multi-line text box draws one even while it is empty

Clause-②: no
Metadata-protocol: none

A Studio metadata form row whose form declares a multi-line text box (`widget: 'textarea'`, or a `type` the form draws as one, such as `textarea` or `markdown`) now draws a multi-line text box whatever it holds. Before, the control followed the current value: an empty or short value drew a one-line input, and a one-line input drops the line breaks typed into it. A skill created without instructions, for example, opened with a one-line instructions box, and rules written one per line were saved run together on one line.

A row whose form declares no control keeps the choice it had: a one-line input for an empty or short value, a multi-line box for a long one. No metadata or schema changed. Nothing to migrate; instructions already saved without their line breaks keep the text they were saved with.
