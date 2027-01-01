---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a tabbed form with child lines no longer shows an empty tab for a field group the reader may not see

A tab that names a field group of which the reader may see no field was left out of a tabbed form, but not when the form also had child lines (`subforms`): a member then found an empty tab named "Tab 2". The tab is now left out there too. A tab whose group name is wrong stays visible to a reader who is served the whole definition, so its author can find the mistake.

Clause-②: no
Metadata-protocol: none
