---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): "How this was computed" shows an object query's fields and select values by their labels

The block drew an object query's filter, grouping and aggregations by machine name (`stage`, `amount`, `closed_won`), in every language. It now shows each field and each select value by its label in the reader's language, with the machine name on the tooltip. A field reached through a reference reads as each step's label (`Account / Region`). A field the reader is not served, or a host with no data adapter, still shows the machine name. The answer payload is unchanged.
