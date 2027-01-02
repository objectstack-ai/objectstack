---
'@object-ui/app-shell': patch
---

fix(ui): the top bar names the record while it is edited

Clause-②: no
Metadata-protocol: none

- On a phone, the edit page's top bar showed `#` and the first characters of the record's id. It now shows the record's name, as the record page does, and clears it when the page is left.
- A record named by a related record shows that record's name. When the reader may not read it, the bar shows the record's own name, never the stored id.
- While the record loads, and when it cannot be read, the bar reads as it did.
