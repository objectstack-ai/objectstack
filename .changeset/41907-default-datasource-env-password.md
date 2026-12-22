---
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

fix(runtime, cli): a project's declared default datasource reads its password from `OS_DATASOURCE_<NAME>_PASSWORD`

Clause-②: yes (widening)
Metadata-protocol: none

A project whose `datasourceMapping` default rule names a declared `mysql` or `postgres` datasource with a credential-free URL could not boot: `os dev`, `os start` and `os serve` opened it as `default`, a name no password variable is read for, and MySQL answered `Access denied … (using password: NO)`. Every other datasource declared in code already read its variable. Now this one does too: a default datasource named `crm_primary` reads `OS_DATASOURCE_CRM_PRIMARY_PASSWORD` at connect.

- The rules of the variable are unchanged. The name is derived from the datasource name, a declared credential wins, and the variable is read only while `OS_DATASOURCE_ENV_CREDENTIALS` is `on`, which `os serve`, `os start` and `os dev` set unless you do.
- `OS_DATABASE_URL` and `--database` still win over the declared default, and a database named that way never reads the variable.
- When the database refuses the login, the error names the variable to set.
- One-shot commands such as `os migrate plan` leave the switch off. With `OS_DATASOURCE_ENV_CREDENTIALS=on` in the environment or `.env`, they now read the variable for the default datasource, and `os migrate plan` / `apply` for every declared managed datasource they connect. Without it, their error names the switch.

For hosts that embed the runtime: `createStandaloneStack` takes an optional `databaseUrlDatasource`, `DefaultDatasourcePlugin` an optional `credentialDatasource`, and `DatasourceConnectionService.connect()` an optional `credentialDatasource` beside `asDefault`. A host that passes none of them connects exactly as before.
