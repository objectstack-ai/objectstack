---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the draft-changes panel names background jobs

Clause-②: yes (widening)
Metadata-protocol: none

A pull job can be drafted on a running system now (ADR-0153 D11), so the panel counts it as “{{count}} background jobs”, in all eleven languages, instead of under its raw type name.
