---
'@objectstack/spec': minor
'@objectstack/service-datasource': patch
---

fix(spec,service-datasource)!: a datasource's `ssl.ca`, `ssl.cert` and `ssl.key` take PEM text, and a file path is refused by name

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill describes the three keys)

**BREAKING** A PostgreSQL, MySQL or SQL Server connection with TLS on is refused while `ssl.ca`, `ssl.cert` or `ssl.key` of its datasource holds a text that is not PEM, such as a file path. The message names the key and says to paste the content of the file; it never repeats the value.

FROM `ssl: { enabled: true, ca: '/etc/ssl/db-ca.pem' }` TO `ssl: { enabled: true, ca: '-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----' }`: paste the content of the file, with its line breaks.

The descriptions said a file path works, and it never did: nothing reads the file. What a path did until now, and what changes:

- In `cert` or `key` the connection failed, with an error that named no setting. It still fails, and now says what to write.
- In `ca` with `rejectUnauthorized: true` the server's certificate could not be verified. The same.
- In `ca` with `rejectUnauthorized: false` the database client ignored the value and the connection **opened**. After the upgrade it is refused. Paste the certificate's content into `ca`, or delete `ca`: without it the connection opens as it did before.

The refusal comes when the server connects. A datasource declared in code stops the server from starting until the key is corrected when objects are bound to it, a `datasourceMapping` rule routes objects to it, it has `validation.onMismatch: 'fail'`, or it is the primary one; `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` starts the server without that datasource. One created in Setup fails alone, with a warning, and the server runs.

A PostgreSQL `config.url` that sets TLS itself (`?sslmode=`, `?ssl=`, `?sslrootcert=`, `?sslnegotiation=direct`) replaces the `ssl` block, as before. The keys beside it are not used and not judged, and the connection is unchanged. A url whose own setting cannot be read, such as an `sslrootcert` that names no file, did not connect before either; there the keys are judged first.

An object stored in `config.ssl`, which a save has long refused, is judged the same way when it connects. With `ssl.enabled: false` the three keys are not read and not judged. Saving a datasource is not refused.

<!-- adr-0087: registered datasource-ssl-pem-text-only -->
