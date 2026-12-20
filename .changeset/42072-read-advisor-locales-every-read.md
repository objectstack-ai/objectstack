---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(metadata): a host's read advisory is composed in the reader's language on the active and layered reads too, not only on the draft read

Clause-②: yes (widening)
Metadata-protocol: added

A host's read advisor (`IMetadataReadAdvisor`) adds warnings to `_diagnostics.warnings` on the served metadata reads. Until now only the draft read (`GET /meta/:type/:name?state=draft`) handed it the caller's languages, so on Studio's edit page the advisory showed in the host's default language whenever no draft was pending, and switched language when one appeared.

The REST door and the runtime dispatcher now state the caller's user-text locales (the request's locale, then the workspace default) on every by-name read, the active one included, and on the layered read (`/meta/:type/:name/layers`). `GetMetaItemCachedRequestSchema` and `GetMetaItemLayeredRequestSchema` gain an optional `userTextLocales` member, and the cached read hands it to the by-name read it delegates to. The advisories ride the item the cached read hashes, so a body composed in another language answers another `ETag`, never a `304` for the first language's validator.

The two added keys are request members the door states; no metadata item gains a key. A host with no advisor, and an in-process reader that states no locales, are served exactly as before.
