---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): a marketplace install shows how long it has been running, and an install into another environment says when that environment serves it

Clause-②: yes (widening)
Metadata-protocol: none

An install from the marketplace package page used to show only a busy button (**Working…** for an install into this runtime, **Installing…** for a hosted one) for the 20 to 40 seconds it can take. No install door reports phases, so the page now says what it can measure itself:

- **While the install request is open**, the page shows the time it has been running (`Elapsed: 0:12`). After ten seconds it adds that installing can take a while and that the page updates on its own when the install finishes, so the admin does not leave or click again.
- **After the control plane's console installs into another environment**, it no longer answers "installed" at once. It reads that environment's served state from `GET /api/v1/cloud/environments/:id/packages/:manifestId` (the SDK's `environments.packages.get`): **Installed. Waiting for the environment to load it…**, then **Live**, or **Installed, but the environment failed to load it** with the reason the environment reported. A wait that runs out says the environment has not loaded it yet and offers **Check again**. A control plane whose answer carries no `served` state gets the old sentence.

An install into this environment still waits for its app to appear, and an install into this runtime still answers once the running kernel has loaded the package, as before.

The six new strings are in every shipped language, under `marketplace.install` of the marketplace namespace.
