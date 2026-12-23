---
"@objectstack/service-package": patch
"@objectstack/metadata-protocol": patch
"@objectstack/runtime": patch
---

A server whose PostgreSQL user has no DDL rights now starts on a database that is up to date (#42845).

Clause-②: no
Metadata-protocol: none

The boot used to send DDL for tables and indexes that already existed, and PostgreSQL refuses that DDL before it looks whether they exist. Now the boot reads the catalog first:

- `sys_packages` and its index are created only when they are missing. Before, the boot failed here.
- The unique indexes on `sys_setting`, `sys_notification_preference` and `sys_metadata_activation` are left alone when they already have the right definition. Before, each one printed an ERROR line on every boot, and an owner's boot rebuilt the first two every time.

On an empty database, or on one without `sys_packages` or its index, the boot stops when the user may not create them. Its last line now names the user, the missing right, `os migrate apply` and `OS_SKIP_SCHEMA_SYNC`. On an empty database it no longer blames the organization-ownership marker.

When another table or a column is missing, the server starts. It logs `Schema sync FAILED` for that object, and writes to it can fail. So a clean start does not prove that the database is up to date: run `os migrate apply` as the owner of the tables before you start a new version.

`OS_SKIP_SCHEMA_SYNC=1` still works and is no longer needed for this setup.
