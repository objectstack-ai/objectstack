---
'@objectstack/platform-objects': patch
---

fix(platform-objects): a unit of measure is titled by its label, not its code

Clause-②: no
Metadata-protocol: none

`sys_unit` now declares `label` as its title field (`nameField` and `displayNameField`), where it declared `code`. An admin who creates a unit 斤 with code `JIN1` now sees 斤 in the "created" message, the record header, list titles and pickers, instead of `JIN1`. A quantity still stores and names its unit by code; only the unit row's own title changes. `sys_standard_unit_setting` and `sys_exchange_rate` keep their code titles.
