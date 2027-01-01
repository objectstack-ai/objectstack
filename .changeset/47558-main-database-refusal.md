---
'@objectstack/service-datasource': patch
'@objectstack/objectql': patch
---

fix(service-datasource): the refusal for an unreachable main database no longer offers a setting that does not start the server

Clause-②: no
Metadata-protocol: none

With `OS_DATABASE_URL` at a server that does not answer, `os start` refused and named `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` as the way to start anyway. With that setting it printed `DEGRADED BOOT: … starting anyway` and then stopped at the auth plugin, which reads the main database while it starts.

- The refusal for the main database now says what to check instead: that the database server is running and can be reached, and that the address, the database name and the credentials are right.
- With the setting, the banner for the main database no longer says "starting anyway". It says that `os start` and `os serve` stop without that database, and that a failure to read it reported afterwards has this cause.

The setting works as before: a server still starts with it when a datasource other than the main database is down, and so does an embedded host whose plugins read nothing from the main database.
