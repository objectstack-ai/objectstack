---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/service-datasource': patch
---

fix(datasource): a SQL Server, Oracle or remote Turso datasource that cannot be reached shows "error", not "connected"

Clause-②: yes (widening)
Metadata-protocol: none

Connecting to these three asked the server nothing, so a wrong password or an address where nothing answers was recorded as connected. Connecting now asks the server one question, and a failure is reported as a PostgreSQL failure is: `status: error` with the reason in `statusReason`, when the datasource is created and after a restart. At boot the same rule applies as for PostgreSQL: a datasource that objects depend on stops the boot, unless `OS_ALLOW_DRIVER_CONNECT_FAILURE` is set, and any other one is left unconnected with a warning.

Before you upgrade, note what this changes for a SQL Server, Oracle or remote Turso database that is down while the server starts: the server used to start anyway, and the objects worked once the database came back. Now the start stops as described, and a datasource left unconnected stays so until a restart or until it is saved again in Setup.

A failed Test of a connected datasource now sets its status to `error`, and a Test that passes sets it back. The connection pool stays in place either way, and a datasource the host's policy refused keeps showing `blocked`. After a failed connect, `remote-tables` and the other schema reads name the cause. The health check on Oracle asks `SELECT 1 FROM DUAL`, which versions before 23ai can answer.

`DatasourceConnectionService` gains `recordTest` and `listReportedStates`, and `ExternalDatasourceServiceConfig` an optional `recordTest`.
