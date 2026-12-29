---
"@objectstack/spec": minor
"@objectstack/service-datasource": minor
"@objectstack/driver-sql": patch
---

Clause-②: yes (widening) — a new `allowPublicKeyRetrieval` key on a mysql datasource's `config`
Metadata-protocol: added

The refusal of a MySQL 8 user over a connection without TLS now says what to write and where.

A new user on MySQL 8 signs in with `caching_sha2_password`, which needs TLS. Without it the server did not start, and the message named options of the database client that a connection URL or a datasource does not show. The message now names TLS first: `?ssl={"rejectUnauthorized":true}` in the connection URL, or `ssl: true` in the datasource's `config`.

On a network you trust you can sign in without TLS: `?allowPublicKeyRetrieval=true` in the URL, as before, or the new key `allowPublicKeyRetrieval: true` in a mysql datasource's `config`, which was refused as unknown until now. It is in the connection form in every language. It stays off unless you set it, because anyone on the network path can then read the password. `false` in `config` also turns off the same option in the datasource's `url`.

The Drivers page has a section on this, with the certificate a MySQL server makes for itself.
