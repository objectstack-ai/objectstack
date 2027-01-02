---
'@objectstack/core': patch
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(cli): a restart turns on the flows, triggers and approvals an installed app requires

Clause-②: yes (widening)
Metadata-protocol: none

- `os serve`, `os start` and `os dev` read the installed apps before they choose the services, and turn on `automation`, `triggers` and `approvals` if an installed app lists them in `requires`. Before, the flows and approvals of an app that was installed on a server without these services never ran, until somebody edited the server's own `requires` list. No other service is turned on this way.
- **After this update, the next start of such a server turns them on.** The scheduled flows of all its installed apps then run.
- A service that cannot be loaded for an installed app is one warning that names the app and the service. The server starts without it. The same holds for `job` and `queue`, which two of them bring under `--preset minimal`. A module of an app that is switched off does not count.
- The install answer asks for a restart in place of an edit: in the entry `required-capability-not-running` these services carry `atRestart: true`. The command line and the Console say the same. An unmanaged copy, and an environment that someone else hosts, answer as before. For `push` on a server with no control plane that is started from an app, the answer now says to add it to the list and to set up a push transport in that app.
- On a database server (PostgreSQL, MySQL, a remote libSQL database) the start asks the database which apps are installed, on one short connection that writes nothing, so a server with a new disk runs the same services. Without an answer in 5 seconds it turns on none of the three and logs one warning. A project that connects such a database with a driver plugin of its own cannot be asked before the start: there the install answer keeps asking for an edit of the `requires` list.
- `os migrate plan` and `os migrate apply` know the tables of these services on such a server.
- A server started with `--preset minimal` whose app requires `triggers` now gets `job` and `queue` too. Before, that server did not start. Every other server mounts what it did.
- `@objectstack/core` exports `INSTALLED_APP_CAPABILITIES`. `@objectstack/cloud-connection` exports `installedAppsRequiring`, `INSTALLED_APP_CAPABILITIES_SERVICE`, `PackageRecords` and `databaseIsShared`. `DefaultDatasourcePlugin` (`@objectstack/runtime`) gains `readBeforeStart`, and `hostNamedStorage` of `MarketplaceInstallLocalPlugin` is public. `@object-ui/i18n` gains `marketplace.install.missingServices.restart` and `.scheduled` in every console language.
