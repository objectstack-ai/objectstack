---
'@objectstack/cli': patch
---

fix(cli): `os serve` builds the platform's database beside an OData datasource

A stack that mounted `createODataDriverPlugin(...)` and no store of its own did
not boot. `os serve` took the plugin for the platform's database because its
name contains `driver`, so it built none, not even the one `OS_DATABASE_URL`
names, and looked for the platform's own tables in the OData service. The boot
ended with `FORM_TYPE_SWITCH_REQUIRED`, which had nothing to do with it.

`os serve` now builds the database unless a plugin provides it. A driver that
serves an external service is left out of that question: the OData plugin's, and
any plugin's whose exposed driver serves a declared datasource with
`schemaMode: 'external'` or `'validate-only'` on a driver the platform does not
ship. In production with no `OS_DATABASE_URL`, such a stack is now told that it
has no storage and how to give it some.

A stack that mounts its own store (`new DriverPlugin(driver)`,
`DefaultDatasourcePlugin`) keeps it as its only database, as before. If you
added a `DefaultDatasourcePlugin` only to get an OData stack to boot, it keeps
working; to drop it, set `OS_DATABASE_URL` to the same database first.

If you wrote your own plugin for an external driver from the earlier recipe in the
virtual objects guide (a plugin that registers a `driver.<name>` service from
`init`), it did not boot before and still does not: the plugin exposes no driver,
so `os serve` cannot tell it from a store of your own. Mount the driver with
`new DriverPlugin(driver)` from `@objectstack/runtime` instead.

Clause-②: no
Metadata-protocol: none
