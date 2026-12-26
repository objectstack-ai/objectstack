---
'@object-ui/fields': patch
'@object-ui/plugin-dashboard': patch
---

The record picker and the drawer behind a dashboard row name a field as a list does: by its translation, else by the label the field declares, else by its name. Before, both made an English heading out of the machine name, so a picker over fields labelled in Chinese was headed "Name", "Weight", "Weight Unit".

In the picker this covers the columns of the table and the names of its filters. A label the author wrote on the column itself still comes first. A picker whose columns the console chooses now shows the translation where there is one; it used to stop at the declared label.

Clause-②: no
Metadata-protocol: none
