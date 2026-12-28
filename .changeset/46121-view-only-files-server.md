---
'@objectstack/spec': minor
'@objectstack/service-storage': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/mcp': patch
'@objectstack/plugin-approvals': patch
---

feat(storage): an organization can keep people who only view a record from downloading its files

Clause-②: yes
Metadata-protocol: added

Nothing changes until a distribution registers the `file-download-control` service and an administrator turns the restriction on. The open edition registers none: whoever may read a file may download it, as before.

- **The restriction.** Where it applies, a person who only views a record is refused by `GET /storage/files/:fileId` and `/url` with the new code `FILE_DOWNLOAD_NOT_PERMITTED` (403). Whoever may edit the record, the uploader and the platform administrator download as before. A file filed with an approval decision follows the record under approval. So do the files of tasks, notes and mail, by rules of their own (#46397). Files no business record holds, other platform objects' files and `public_read` files are not affected.
- **Seeing the file.** For those people the preview doors also answer a PDF, picture, plain text, audio or video file itself, to be shown in place, and `/preview/url` a CSV or SVG, and a picture still loads in an `<img>`. An API key alone is refused.
- **AI assistants** read the content for such a person and get no download link; the notes of `read_file` no longer point to a link that is not there.
- **Copies.** A file one may only view cannot be put on another record. The refusal's sentence changed for every caller: "it is not a file you can open, or it is one you can only view".
- **`GET /auth/me/permissions`** answers `fileDownloadsRestricted: true` when the caller's organization restricts downloads, and has no such key otherwise.
- **New in `@objectstack/spec/contracts`**: `FILE_DOWNLOAD_CONTROL_SERVICE`, `IFileDownloadControlService` and `FileDownloadControlQuery`, and the optional `IFileAccessDelegate.downloadBasis`: the business records a platform object's row is about.
