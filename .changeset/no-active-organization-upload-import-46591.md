---
'@objectstack/types': patch
'@objectstack/rest': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-security': patch
---

fix(storage,rest): starting an upload or a background import with no active organization is refused with 403, not 500

Clause-②: yes
Metadata-protocol: none

Where organizations are kept apart (the `group` and `isolated` postures), a signed-in person with no active organization got a server fault from `POST /storage/upload/presigned`, `POST /storage/upload/chunked` (`INTERNAL`) and `POST /data/{object}/import/jobs` (`IMPORT_JOB_CREATE_FAILED`). These doors now answer what creating a record answers in the same session: `403 PERMISSION_DENIED`, with a message that says no organization is active and to select one. Nothing is stored, as before, and the refusal is no longer logged as a server fault. Any other failure stays a 500.

`@objectstack/types` exports `noActiveOrganizationRefusal` and `noActiveOrganizationMessage`, the one wording these doors and the tenant wall share.
