---
'@objectstack/cli': patch
---

fix(cli): `os serve` builds the platform's database beside an OData datasource

A stack that mounted `createODataDriverPlugin(...)` and no store of its own did
not boot. `os serve` took the plugin for the platform's database because its
name contains `driver`, so it built none, not even the one `OS_DATABASE_URL`
names, and looked for the platform's own tables in the OData service. The boot
ended with `FORM_TYPE_SWITCH_REQUIRED`, which had nothing to do with it.

`os serve` no longer takes the OData plugin for the platform's database, so it
builds one unless another plugin provides it. In production with no
`OS_DATABASE_URL`, such a stack is now told that it has no storage and how to
give it some.

A stack that mounts its own store (`new DriverPlugin(driver)`,
`DefaultDatasourcePlugin`) keeps it as its only database, as before, also when
that driver serves a datasource declared `schemaMode: 'external'`. If you added a
`DefaultDatasourcePlugin` only to get an OData stack to boot, it keeps working;
to drop it, set `OS_DATABASE_URL` to the same database first.

If you wrote your own plugin for an external driver from the recipe in the
virtual objects guide, and the stack has no store of its own, it did not boot
before and still does not: the recipe named the plugin
`com.example.driver-port-schedule`, and `os serve` takes a plugin with `driver`
in its name for the platform's database. Rename the plugin so that its name does
not contain `driver`. The guide now does.

Clause-②: no
Metadata-protocol: none
