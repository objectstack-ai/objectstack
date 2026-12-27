---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): a flow step that reads or writes a record asks for a field, not a key

Clause-②: yes (widening)
Metadata-protocol: none

In Studio, the boxes for a record step's field values and filter said "Key", and Create Record offered the fields through the browser's own suggestion list. On the create, update, get and delete steps the box now says "Field" (字段), and the fields open in the same searchable list as elsewhere in Studio, by label with the API name beside it. A name that is not in the list can still be typed. The messages about a missing or repeated entry say "field" too. HTTP headers and other maps keep "Key" and "Value".

The declared inputs of a connector action open in the same list, and the type of a flow variable is picked in Studio's own list instead of the browser's.
