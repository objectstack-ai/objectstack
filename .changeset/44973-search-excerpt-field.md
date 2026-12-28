---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the global search excerpt comes from the field that holds the most of the typed words

Clause-②: no
Metadata-protocol: none

`GET /api/v1/search` took a hit's `snippet` from the first searchable field that held any one of the typed words. A contact with Phone `+1-628-377-7311` and Mobile `+1-628-377-7312`, searched as `628 377 7312`, was found and shown with the Phone. The excerpt now comes from the searchable field that holds the most of the typed words, and on a tie from the first of them in `searchableFields` order. A page's excerpt is chosen among its description's locales the same way.

A search of one word answers as before, a hit whose fields hold none of the words still carries no `snippet`, and only fields the caller may search are read. Which records are found, and the shape of the answer, do not change.
