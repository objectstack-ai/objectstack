---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

User filters saved without a control style now show in the list. A view that names filter fields and leaves the control style empty draws the dropdown filters, with their per-option counts and the author's default values; before, the list showed no filter at all. In Studio, a control style left empty now reads "dropdown (default)", the style the list uses.
