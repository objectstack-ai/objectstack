---
'@objectstack/service-package': patch
---

Clause-②: no
Metadata-protocol: none

The boot no longer warns that a customization pair the platform created "declares no engines.protocol range". The
log level moved for platform-created pairs only: a `<app>.custom` package written by the ensure door (Studio's first
customization of an App) has no `engines`, so on every restart it was reported as `[protocol] package 'APP.custom'
declares no engines.protocol range; rehydrating without a compatibility check` at `warn`, about a manifest nothing in
the project declares. It is now one `info` line saying the platform created the pair for its App. A pair is
recognised by the App relation the ensure door writes — its App is installed, and it declares the App's pair
namespace and a dependency on the App — never by the `.custom` id alone. Every other package with no range,
including any package you authored, keeps the warning exactly as before. Nothing is stamped on existing pairs and no
data is migrated; nothing to do on upgrade.
