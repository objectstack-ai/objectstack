---
"@objectstack/runtime": patch
"@objectstack/metadata-protocol": patch
"@objectstack/service-package": patch
---

Clause-②: no
Metadata-protocol: none

**A published package is found, and deleting it says so.** `POST /api/v1/packages/publish` stores a package that the running server loads at its next start. Until then `GET /api/v1/packages` left it out, `GET /api/v1/packages/ID` answered `404`, and `DELETE /api/v1/packages/ID` answered `404` after deleting it. Now the three doors agree:

- The list and the detail door serve it with `status: "installing"`, `writable: false` and `disableable: false`. A stored package that the last start refused to load is served with `status: "error"` and the reason in `errorMessage`. So is a stored package whose JSON cannot be read: publishing the same version again replaces it, and `DELETE` removes it. One such row used to leave the list, and every restart, without any stored package. A version published over a package that is already installed changes neither door's answer until the next start.
- `DELETE` answers `200`, names the removed version in `message`, and the uninstall is recorded in the audit log. A second `DELETE` answers `404`.

**`DELETE` now refuses two cases it let through before the next start**, with the answers it already gave after it:

- a published package whose manifest declares `scope: "cloud"` is read-only: `422 WRITABLE_PACKAGE_REQUIRED`;
- a package whose customization package (`ID.custom`) is published and not loaded: `409 RESOURCE_CONFLICT`, naming the customization package to delete first. The delete used to answer `200` and leave the customization package behind without its base.

**A package store that cannot be read is no longer "not found".** When the database refuses the read, the `package` service's `get` and `list` throw `503 SERVICE_UNAVAILABLE` instead of answering `null` and `[]`, so `GET /packages`, and `GET` and `DELETE` of an id the server has not loaded, answer `503`. `POST /packages/publish` answers `503` too, where it could store a manifest without the values its last read had withheld. A deployment without a package store answers as before.
