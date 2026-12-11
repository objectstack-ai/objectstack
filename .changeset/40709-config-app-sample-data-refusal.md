---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): the sample-data doors say why an app started from the server's configuration has no reload

Clause-②: no
Metadata-protocol: none

`POST /api/v1/marketplace/install-local/:manifestId/reseed-sample-data`, `…/purge-sample-data` and `GET …/:manifestId/sample-data` answered an app the server starts from its own configuration (`os dev`, `os serve` on a project) with `404 RESOURCE_NOT_FOUND` "No marketplace install for …", which reads as "not installed" and points a script or an agent at installing the app over the one already running.

For an id the running registry holds as a package the server's own code registered, the three doors keep the same status and code and now say that the server starts the app from its own configuration, that its seed data loads when the server starts, that the action applies only to an app installed from the marketplace, and that starting the server on an empty database loads the seed again. Every other id, a marketplace row whose install record is gone and an authored base included, keeps "No marketplace install for …". The console is unchanged: it offers no sample-data action for these apps.
