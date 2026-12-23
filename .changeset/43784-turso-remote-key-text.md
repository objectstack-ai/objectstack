---
'@objectstack/driver-turso': patch
'@objectstack/driver-sql': patch
---

fix(driver-turso)!: on a remote Turso datasource a key text the database would round no longer reaches the neighbouring row, and integers past 2^53 can be read

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that spells an integer key with a fraction, an exponent or more than 64 bits, and the caller sends the digits instead -->

**BREAKING** for a caller that writes the integer key of an external table on a remote Turso datasource with a fraction or an exponent.

The remote transport compiles its own statements, so the refusal the other SQL databases gained did not cover it. On an external object that declares `id` as text over an integer key, an update or a delete by `"9007199254740993.0"` changed or removed row `9007199254740992` and reported success.

- FROM an id with a fraction, an exponent, or more digits than 64 bits hold reaching a row of a remote Turso table whose key column is an integer, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, and `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id. The fix is to send the key as its digits.
- `"1.0"` and `"1e0"` are refused there too, and a filter on a lookup whose remote column is an integer follows the same rule.
- FROM a read that meets an integer past 2^53 failing with a 500, TO the row, with that integer as a string of its digits. One such key failed the whole list, and an update by it wrote the row and then failed. A count, a total, and a `min` or `max` of a number field past 2^53 answer a rounded number instead, as on the other SQL databases.
- When the column's type cannot be read from the remote database, a request with such a key text fails with a 500 and runs no statement.
- A table whose key is really text is unchanged, and so are the platform's own tables.

A host that hands the driver its own `client` gets the refusals. To read integers past 2^53 it must create that client with `intMode: 'bigint'`. A client the driver creates is set up for it, and `getLibsqlClient()` answers such an integer as text where it used to throw. Neither answers a `bigint` through the driver.

`@objectstack/driver-sql` exports the rule for a subclass with a transport of its own: `assertExactKeyText`, `assertExactKeys`, `primeKeyColumnTypes`, `integerTextAsRead`, and the types `KeyCatalog`, `KeyColumnHost` and `KeyTextFilterHost`.
