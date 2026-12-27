---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): over a disabled package, the refusal of a write that names no package gives the enable as its remedy when an old customization is hidden with it

Clause-②: no
Metadata-protocol: none

A save, draft save, publish, delete or rollback that names no package, of a view, dashboard, report, translation or email template a read-only package ships, answers `403 NOT_OVERRIDABLE` and points to the package's paired `.custom` package. While the package was disabled, and an older customization of that item was still stored under no package, following that sentence went wrong: the write into the `.custom` package succeeded, showed nothing, and replaced the older customization once the package was enabled again.

For a dashboard, report or email template, the refusal in that one case now says to enable the package first, and names no package to write into. Enabled again, the older customization is served as it was stored, and the same request answers the usual sentence, which says where to move it. The changeset `43853-refusals-name-no-disabled-package` says what the other refusals over a disabled package answer. The code, the status and every other refusal are unchanged.
