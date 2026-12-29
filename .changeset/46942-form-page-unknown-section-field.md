---
'@object-ui/console': patch
---

fix(console): a form page leaves out a section field that its object definition does not have

Clause-②: no
Metadata-protocol: none

A form opened by its own address (`/forms/NAME`) drew a text input under the raw name when a section named a field
that the object definition given to the page does not have. What a person typed there could not be saved, and a default
the form declared for such a field made the whole save fail.

The page now leaves the field out and sends nothing for it, by the rule page blocks already use (`servedFieldTest` in
`@object-ui/core`). A stacked section with nothing else in it is not drawn. Someone who may author metadata still sees
the input, so a mistyped name is still found. Public forms, and a page whose object definition did not load, are
unchanged. Tabs and wizard steps keep their number and order.
