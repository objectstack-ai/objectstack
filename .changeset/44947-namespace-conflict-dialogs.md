---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the New blank app and Duplicate dialogs say a taken name in the reader's language when the server answers `422 NAMESPACE_CONFLICT`

Clause-②: no
Metadata-protocol: none

The New blank app dialog now reads `422 NAMESPACE_CONFLICT` as it reads `409`: "This name is already taken". The Studio package menu's Duplicate dialog says a taken copy ID (`409`, or `422 NAMESPACE_CONFLICT`) in English or Chinese instead of the server's English diagnostic; other refusals still carry the server's reason. The package form's request helper and the duplicate helper now carry the envelope's `code` (and the duplicate helper its `status`) on the error they throw.
