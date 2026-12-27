---
'@object-ui/plugin-chatbot': patch
---

fix(chatbot): "How this was computed" names fields and select values by their labels

Clause-②: no
Metadata-protocol: none

An answer read off an object listed its filter, grouping and aggregated fields by machine name (`stage In closed_won`), beside an answer that says "Closed Won". The block now draws each field and each select value by its label, in the display language, with the machine name on the tooltip. A field or value that no object definition the reader is served names keeps its machine name.
