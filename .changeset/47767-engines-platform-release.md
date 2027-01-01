---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/service-package': minor
'@objectstack/cloud-connection': minor
'@objectstack/cli': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(metadata-core,cloud-connection,runtime)!: an app can state the ObjectStack release it needs, and an older system refuses it with both versions

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no published skill teaches `engines.platform`

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed, and an installed package is loaded as before; what narrows is the install of a package whose declared `engines.platform` excludes the running release -->

**BREAKING** An install or update is refused with `422 OS_PLATFORM_INCOMPATIBLE` when the running ObjectStack release is outside the package's `engines.platform`, minor and patch included. Before, that range was not read beside `engines.protocol`, and was compared by major alone without it.

- **Declare it** as `engines: { protocol: '^19', platform: '>=19.3.0' }`. In an app of several packages the range of every package counts. `19.3.0-next.3` meets `>=19.3.0`. The release is the version of the installed `@objectstack/*` packages, not the `OS_RUNTIME_VERSION` label.
- **The refusal** is the same at the marketplace install, `POST /api/v1/packages`, an unmanaged copy and a duplicate. The marketplace install gives it before it reads the content of the package; `POST /api/v1/packages` still answers `400` first for a body that is not valid. `error.details` holds `platformVersion`, `unmet` (each package and its range) and, when a newer release would do, `minimumVersion`.
- **Before the install**, the marketplace list marks the app and says "It needs ObjectStack 19.3.0 or later, and this system runs 19.2.0. Upgrade the platform first, then install.", in every language of the Console. Its page says the same and holds Install. `latest_version.protocol_check` carries the code and the versions. The list only reads the range of the app itself, so put it there and not on an inner package alone.
- **An installed app keeps loading** when the platform no longer meets its range. The start logs one line, `GET /api/v1/marketplace/install-local` gains `platformUnmet` on that app, and its page says so.
- A range that cannot be read is not enforced, as before. The install logs it, and `os validate` and `os build` name it.

Releases up to 19.1 do not enforce the range and install the app whatever it says.

If an install is refused now: upgrade the platform to the release named, or install a version of the app that supports yours. An author whose range is too narrow widens `engines.platform` and publishes again. `engines.protocol` and packages without `engines.platform` behave as before.
