---
'@objectstack/spec': minor
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
---

fix(spec)!: every driver's connection address is held to the same credential rule

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered datasource-config-mysql-url-query-credential-refused -->

**BREAKING** accept-set narrowing, shipped as `minor`. The login secret of a datasource is bound, never written into its connection address. The postgres and turso contracts already refuse it in the address's query string; the mysql contract now does too.

- **Refused at every authoring door** (`POST` / `PATCH /api/v1/datasources`, the metadata save, `os validate`, `os build`): `?password=`, `?password1=` and `?passwordSha1=` in a mysql datasource's `config.url`. Every other parameter, such as `?charset=`, stays legal.
- **Refused in a connector URL** (`providerConfig`, `auth`): `?password1=` and `?passwordSha1=`, because the connector list includes the datasource names.
- **Hidden on read, still writable**: secrets a client reads from the address that the datasource's one secret slot does not hold. mysql `password2` and `password3`; mongodb `proxyPassword`, `tlsCertificateKeyFilePassword`, `key`, `passphrase`, and an `authMechanismProperties` list that holds `AWS_SESSION_TOKEN`, hidden whole. The names are hidden in every driver's address, not per driver. A save that returns the address as it was served keeps them; whoever edits the address writes them again. `@objectstack/spec/data` exports the list as `HIDDEN_URL_QUERY_PARAM_NAMES`.
- **The environment credential** (`@objectstack/runtime`): an address with a refused parameter counts as bringing its own login, so the environment credential is not read for it. A parameter that is only hidden on read does not count.

**What to do instead.** Remove the parameter from the address and enter the password in the secret field of the connection form in Setup → Datasources, or reference it with `external.credentialsRef`. A datasource defined in code reads it from the environment variable derived from its name (`OS_DATASOURCE_WAREHOUSE_PASSWORD` for `warehouse`). A connector names its secret with `auth.credentialRef`.

A stored row keeps connecting, and a save that does not touch the address keeps it. `OS_DATABASE_URL` does not pass through these doors.
