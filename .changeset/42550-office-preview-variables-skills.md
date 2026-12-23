---
'@objectstack/skills': patch
---

docs(skills): the platform skill names the Office file preview variables

Clause-②: no
Metadata-protocol: none

The operations reference's deployment section now says that Office file preview needs a converter the host runs (Gotenberg 9.x), that an unconfigured deployment keeps Office files download only, and names the six variables with their defaults: `OS_STORAGE_PREVIEW_CONVERTER_URL`, `OS_STORAGE_PREVIEW_CONVERTER_USERNAME`, `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD`, `OS_STORAGE_PREVIEW_MAX_SOURCE_MB` (30), `OS_STORAGE_PREVIEW_MAX_PAGES` (50) and `OS_STORAGE_PREVIEW_TIMEOUT_SECONDS` (25), pointing to the self-hosting guide's File preview section. Nothing in the platform changes.
