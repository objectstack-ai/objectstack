---
'@objectstack/spec': patch
---

docs(spec): the 19.0.0 migration entry about doc reads that name no package says what the metadata service read does when a package is enabled

Clause-②: no
Metadata-protocol: none

The acceptance text of the entry `doc-bare-read-environment-entry-first` said that the in-process metadata service read (`get('doc', NAME)`) answers the holder's doc after that holder is enabled. It does not: that read answers the doc of the artifact the server booted, before and after an install, an enable or an uninstall. The text now says so. Only the words change; no read, write or key behaves differently.
