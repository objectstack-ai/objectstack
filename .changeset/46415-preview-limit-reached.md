---
'@objectstack/service-storage': patch
'@objectstack/spec': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(storage,fields): when the month's Office previews are used up, the preview says so instead of "busy, try again"

Clause-②: yes (widening)
Metadata-protocol: none

A host that counts conversions in front of its preview converter answers `402` once this deployment's allowance for the month is used up. The preview doors now answer that `403 PREVIEW_LIMIT_REACHED`, where they answered `502 PREVIEW_CONVERTER_UNREACHABLE`. Any `402` on the converter's address is read this way, one from a proxy or gateway in front of it included. The file's own record is left as it was, so the preview works again once the allowance does, and files that already have a preview still open.

The console draws it as its own state, with the download and no retry, in the 11 console languages (`fields.filePreview.limitReached`). A person who may view the file and not download it reads the same state without the download (`fields.filePreview.viewOnlyLimitReached`).

A Gotenberg converter never answers `402`, so a deployment that runs its own is not affected.
