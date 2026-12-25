---
'@objectstack/spec': patch
'@object-ui/i18n': patch
---

docs(spec, i18n): the `setup.write` capability's description says it also starts a data sync now

Clause-②: no
Metadata-protocol: none

Starting a sync job on demand (`POST /api/v1/automation/_sync-run`, Studio's **Sync now**) needs `setup.write`, but the capability's description named only saving Setup pages and removing the rows a sync wrote. An administrator choosing who gets the capability now reads all three. The description is updated in `@objectstack/spec` and in each of the console's eleven language packs. No capability, scope or check changes.
