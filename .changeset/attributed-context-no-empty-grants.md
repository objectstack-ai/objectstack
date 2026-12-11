---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

Clause-②: no
Metadata-protocol: none

An elevated write made for a named person no longer carries empty `positions` / `permissions` beside that person's id: the flow activation ledger write, the approval decision made through an emailed action link, and connector connection and credential writes. A `runAs: 'user'` hook those writes fire now runs on the person's own grants in their organization, instead of the member baseline the empty arrays used to leave it on. The write itself is authorized exactly as before. Hand-built contexts follow the same rule: carried arrays are kept as they are, even empty ones; leave them off to have the person's grants resolved.
