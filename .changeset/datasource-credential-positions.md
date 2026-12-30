---
'@objectstack/spec': minor
'@objectstack/service-datasource': patch
---

fix(spec)!: a datasource address and its options follow one credential rule on every driver

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered datasource-config-address-login-positions-refused -->

**BREAKING** accept-set narrowing, shipped as `minor`. A datasource's login secret lives in the bound secret and its certificates in the datasource-level `ssl` block. The rule now covers the positions of the connection address and of the mongodb options it did not name yet.

- **Refused, mysql**: an `ssl` query parameter of `config.url` whose TLS options object holds a private key (`key`). A profile name (`?ssl=Amazon%20RDS`), a boolean and an object without key material stay accepted and are served as written.
- **Refused, every driver**: an address whose user name or password holds a reserved character as it is (`mysql://user:pa/ss@host/db`), in `config.url` and in turso's `syncUrl`. No database client can read such an address. postgres already refused it; mysql, mongodb and turso now do. A readable address is not affected, whatever its path or query holds.
- **Hidden on read, still writable**: secrets that have no slot. In a mysql `ssl` parameter `passphrase` and `pfx`. In mongodb `config.options`: `pfx`, the secrets of every `autoEncryption.kmsProviders` entry (named providers such as `aws:one` and the `accessToken` of `azure` and `gcp` included), `autoEncryption.proxyOptions.proxyPassword`, and `tlsCertificateKeyFilePassword` of each `autoEncryption.tlsOptions` provider. `pfx` as a mongodb query parameter. A save that returns the datasource as it was served keeps them.
- **mongodb option names in any letter case.** The client reads the name directly under `config.options` in any letter case, so both sides of the rule do too: `Auth.password` is refused like `auth.password`, and a withheld option is named as the author spelled it. A name below the option (`password`, `kmsProviders`, `aws`) is read as documented. An edit that writes a stored option in another letter case replaces it, and the answer names the stored one in `droppedWithheldKeys`.
- **Hidden on read, stored rows**: `password` and `authToken` with every driver, also the one a driver's own contract does not list; the `key`, `passphrase` and `pfx` of an object a mysql, postgres or mssql row holds in `config.ssl`, which is a switch today; and the login of a stored address that no client can read. The command line prints such an address without its login too.
- **An edit in Setup stores what was entered.** A new value written at a position the read withholds is the value stored; before, the row kept its old one while the connection used the new one until the next restart. For a stored address that no client can read, saving the address as it is shown with the password in the secret field replaces it.

**What to do instead.** Move the private key and its certificates to `ssl: { enabled: true, rejectUnauthorized, ca, cert, key }` next to `driver`, as PEM text, in a datasource defined in code: a datasource made in Setup has no field for a client private key, as is the case for `ssl.key` today. The block has no slot for a passphrase, so write the key without one. Leave the password out of the address and enter it in the secret field of the connection form in Setup → Datasources, or reference it with `external.credentialsRef`; a datasource defined in code reads it from the environment variable derived from its name (`OS_DATASOURCE_WAREHOUSE_PASSWORD` for `warehouse`). A reserved character in a user name is percent-encoded (`/` is `%2F`).

A row stored in the database keeps connecting as it did. A project or a built artifact that declares one of the two refused addresses is refused when it is built and when it is started, and the message names the position and where the value belongs instead. `OS_DATABASE_URL` does not pass through these doors.
