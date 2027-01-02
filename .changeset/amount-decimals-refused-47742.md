---
'@object-ui/fields': patch
'@object-ui/components': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(console): an amount typed with too many decimal places is refused, never stored rounded

Clause-②: yes
Metadata-protocol: none

- An amount typed with more decimal places than its currency has (10.999 dollars) used to be stored as another number (11), without a word. A list cell, a form, a field edited in place on the record page and the record page's own edit state now all say how many places the amount takes, keep what was typed and send nothing.
- An amount stored with more places than that is the record's own: it is never refused while it is left as it is, so the other fields of the record still save.
- The places follow the currency: none for the yen, three for the Kuwaiti dinar. An amount whose record names no currency is not limited.
- `@object-ui/fields` exports `amountRefusals`, the one rule these editors share.
