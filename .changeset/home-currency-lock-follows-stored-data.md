---
'@objectstack/service-settings': minor
---

feat(service-settings): the home currency is locked by the first stored amount, not by a declaration

Clause-②: yes (widening)
Metadata-protocol: none

Ruling record 8142681234 on objectstack#46460. While the database holds no record
of an organization's home currency, a change of `localization.currency` is now
accepted until data holds it: an exchange rate, or a stored row of an object that
declares a home amount (an empty amount and a row in the recycle bin count).
Installing an app that declares a home amount no longer locks the currency, and a
restart no longer records it, before the first such row. A database that already
holds a record is not released: while a record stands, a change is refused exactly
as before.

What a caller can see:

- The refusal is the same `SETTINGS_VALIDATION` error. Its sentence and the
  Localization page's statement now end with what holds the lock when no record
  stands ("no record is stored in an object with a home-currency amount, the
  recycle bin included"), in all 11 languages. The warning shown while the
  currency is unset no longer says that a saved currency cannot be changed.
- One new value of the refusal's `constraint.lockedBy`: `'unread'`, with the
  names of the objects whose tables could not be read. A read that fails is not
  taken for "no rows", so the change is refused until the table reads.
- The first row and the record of the currency are written in one unit of work
  where the driver has transactions, and the row is converted into the code
  that is recorded. A save of the currency that meets a first writer's open
  unit waits for it, and is refused with the lock's existing refusal
  (`lockedBy: 'recorded'`) once that unit has committed. Nobody is answered a
  success for a currency that is not in force.
- Until every organization has its record, an insert into the exchange rates
  or into an object that declares a home amount runs in a transaction of its
  own (one `BEGIN` and one `COMMIT` more). After that the insert sends the
  statements it sent before. Writes of settings rows run in a transaction too.
- On a driver without transactions the insert is unchanged and the record is
  written after the row, as before; a save that races that one first write is
  not held apart there.

`@objectstack/objectql` moves from this package's development dependencies to
its dependencies: the record uses its `runInSavepoint`.
