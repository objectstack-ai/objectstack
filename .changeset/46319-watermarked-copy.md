---
'@objectstack/spec': minor
'@objectstack/service-storage': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-hono-server': patch
'@object-ui/fields': patch
'@object-ui/permissions': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(storage): a person who may only view a file can download a copy marked with their name

Clause-②: yes
Metadata-protocol: added

An organization can offer everyone who reads a file a copy marked with their name, their account and the time, whether or not it lets them have the original. Marking is done by a provider the host registers. The open edition registers none, so nothing changes there.

- **`GET /api/v1/storage/files/:fileId/watermarked`** answers the marked bytes to a signed-in session that may read the file, with `Cache-Control: private, no-store`. An Office file is answered as its preview's PDF, marked, and `202 { status: 'generating' }` while that is being made. It never answers the original: a file that cannot be marked is refused with one of the `WATERMARKED_COPY_*` codes and a sentence for the person in `userMessage`.
- **`IFileDownloadControlService.watermarkedCopy`** (`@objectstack/spec/contracts`) is the optional provider: `isOffered` reads the organization's switch, `make` marks one file or says why it will not.
- **`watermarkedCopiesOffered`** on `GET /api/v1/auth/me/permissions` is `true` where the organization offers it, and absent otherwise.
- **Console**: the file preview and the attachments list show "Download watermarked copy". Where it is offered, the other button reads "Download original".
- The audit log records each copy as a download, with `rendition: 'watermarked'`.
- A cross-origin page can read `Content-Disposition` and `x-objectstack-incomplete-copy`, which say what the copy is called and what it leaves out.
- `resolveWatermarkPerson` (`@objectstack/plugin-auth`) answers whom a mark names; while an administrator impersonates someone, that is the administrator.
