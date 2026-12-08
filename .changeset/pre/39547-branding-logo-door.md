---
'@objectstack/service-settings': patch
'@objectstack/service-storage': patch
'@objectstack/cloud-connection': patch
---

feat(branding): an uploaded logo is shown before sign-in through one anonymous logo door

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: every visitor of a single-organization deployment whose Branding logo is an uploaded file (`branding.logo_url` set to `/api/v1/storage/files/ID`): the sign-in page, the loading screen and a link preview's `og:image`.

- **Before:** an uploaded file is private, so an anonymous visitor's browser was refused it and the logo showed as a broken image before sign-in.
- **Now:** `GET /api/v1/branding/logo` serves the bytes of the file the saved `branding.logo_url` names, and of no other file. `/api/v1/runtime/config` hands anonymous readers that door's absolute address instead of the raw storage path. The stored file stays `acl: 'private'`; the storage download doors still refuse it to an anonymous caller. A replaced logo stops being served on the next request.
- The door serves only a committed PNG, JPEG, WebP or SVG of at most 1 MB that no record owns, judged from its bytes as well as its name, with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `X-Content-Type-Options: nosniff` and a 60-second public cache. An external `http(s)` logo is answered with a redirect; the server never fetches it. No logo answers `404`.
- The logo door serves a stored file only when the person who saved the setting uploaded it. The door judges this on every request, from the stored setting row's writer and organization and the file's uploader and organization: a row naming a file someone else uploaded, a file of another organization, and a stored-file value set by an `OS_*` override or a declared default (no row, so nobody who saved it) answer `404` like an unset logo, with one warning per value, and `/api/v1/runtime/config` hands out no logo address for them. `/api/v1/runtime/config` judges the address from the file's `sys_file` row (committed, record-free, its declared size and file type, its uploader and organization) and reads none of the file's bytes; the door judges the bytes on each fetch. An external `http(s)` logo is redirected to as before.
- Saving `branding.logo_url` as a storage file is refused when the door would not serve it, when the file is another organization's, or when the person saving did not upload it, so a write with no acting person is refused it, while an external `http(s)` logo saves from any writer as before.
- `@objectstack/service-storage` registers the in-process reader as the `storage.standalone-image` service, with `read` (the row and the bytes) and `inspect` (the same row rule, no byte read; types `StandaloneImageRow`, `StandaloneImageRowRead`); `@objectstack/service-settings` exports the door (`registerBrandingLogoDoor`, `BRANDING_LOGO_DOOR_PATH`), registers the address service `settings.branding-logo-door`, and adds `SettingsService.getWithRow`, a key's resolved value with the stored row that answers it (its writer and organization).
