---
'@objectstack/spec': patch
---

docs(spec): the 19.0.0 migration entry about doc reads that name no package claims nothing for the metadata service read

Clause-②: no
Metadata-protocol: none

The acceptance text of the entry `doc-bare-read-environment-entry-first` said that the in-process read of the running server's metadata service (`get('doc', NAME)`) starts to answer the holder's doc when that holder is enabled, and listed that read among those that answer the holder's doc once stored rows are loaded. That service is not kept in step with a package installed, enabled or uninstalled while the server runs, so the text now claims nothing for it. Only the words change; no read, write or key behaves differently.
