---
'@object-ui/components': patch
---

fix(components): a dialog that starts with a record header opens with no tip showing

Clause-②: no
Metadata-protocol: none

When a dialog opens it puts the focus on its first control. In a page that starts with a record header that is the button that copies the record ID, so its "Copy record ID" tip opened over the start of the title, and the first press of Escape closed only the tip.

The dialog now opens with no tip, and the first Escape closes it. The focus still starts on the same control, and the header's tips still open when a person moves the pointer over a button or tabs to it.
