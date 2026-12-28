---
'@object-ui/app-shell': patch
---

fix(console): the field names of an object's open field list stay in view on a phone

Clause-②: no
Metadata-protocol: none

In the Object permissions table of a permission set, in Setup and in Studio, opening an object's Fields list on a phone and scrolling the table sideways moved the field names off the screen, so the Readable and Editable boxes lost their labels. The open list now stays in place while the object columns scroll, in left-to-right and right-to-left languages. In Studio, where the list also has a row condition column and is wider than a phone, the list scrolls by itself with its field names in place. A table that fits its page looks as before.

The object names of a long table no longer show through the bar that holds Save and Discard changes, on any screen size.
