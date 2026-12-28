---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/service-datasource': patch
---

fix(datasource): a SQL Server, Oracle or remote Turso datasource that cannot be reached shows "error", not "connected"

Clause-②: no
Metadata-protocol: none

Connecting to these three asked the server nothing, so a wrong password or an address where nothing answers was recorded as connected. Connecting now asks the server one question, and a failure is reported as a PostgreSQL failure is: `status: error` with the reason in `statusReason`, when the datasource is created and after a restart. At boot the same rule applies as for PostgreSQL: a datasource that objects depend on stops the boot, unless `OS_ALLOW_DRIVER_CONNECT_FAILURE` is set, and any other one is left unconnected with a warning.

A failed Test of a connected datasource now sets its status to `error`, and a Test that passes sets it back. The connection pool stays in place either way. After a failed connect, `remote-tables` and the other schema reads name the cause. The health check on Oracle asks `SELECT 1 FROM DUAL`, which versions before 23ai can answer.
