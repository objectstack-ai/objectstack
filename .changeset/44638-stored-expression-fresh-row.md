---
'@objectstack/objectql': patch
---

fix(objectql): a stored computed field agrees with its record when two people save at the same moment

Clause-②: no
Metadata-protocol: none

A field with a column and an `expression` was computed from the record as it stood before the `beforeUpdate` hooks. When another update of the same record committed in between, the record kept both people's inputs and a result worked out from the old one, until an input was changed again.

- **An update by id that writes an input of such a field**, or the field itself, now reads the record again after its hooks and computes from that. The second read and the write share one short transaction that locks the row, on SQLite, PostgreSQL and MySQL. The `beforeUpdate` and `afterUpdate` hooks run outside it, as before.
- **The rest of the save judges the same record**: the validation rules, the row check, the home-currency amount, and `previous` in `afterUpdate`, which is now the record this save really replaced. `previous` in `beforeUpdate` is unchanged.
- **A record deleted while the save waited** is answered with `RECORD_NOT_FOUND`.
- **Cost.** Such an update sends three more statements (begin, read, commit), or one more inside an open transaction. An update that writes no input sends what it sent before.
- **Where no row can be locked** (memory, MongoDB, a remote libSQL database, an external object) the record is read again without a lock: the time the hooks take is covered, the moment between the read and the write is not.
- **An update with `increment`** does not read the record a second time. Where it cannot lock the record (an object on a second datasource, a remote libSQL database), its statement now also compares the fields that the expression reads, and answers `CONCURRENT_UPDATE` (409) when one of them changed, instead of storing an old result. A list, JSON or file field is not compared.
- An update of many records (`multi: true`) is unchanged.
