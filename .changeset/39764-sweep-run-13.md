---
'@objectstack/driver-turso': patch
'@objectstack/service-messaging': patch
---

fix(driver-turso): a remote Turso connection no longer declares a row lock it cannot take

Clause-②: no
Metadata-protocol: none

`TursoDriver` inherited `supports.lockRows: true` from the SQL driver in every mode. Its remote mode has no transactions and its `find()` receives no driver options, so a `lockRows` request sent straight to the driver came back with unlocked rows. Remote mode now declares `lockRows: false`. Local and embedded-replica modes keep `true`.

Through the engine, a read on a remote Turso object that asks for `lockRows` was already refused, because no transaction can reach that driver. The refusal now names the driver instead. FROM: `428 PRECONDITION_REQUIRED` (no transaction). TO: `501 NOT_IMPLEMENTED` (the driver cannot lock). Nothing that was served is refused, and a predicate delete behaves as before.

`@objectstack/service-messaging`: comments only. They no longer say the hook that keeps an unset notification digest empty can be removed; it is still needed on a self-hosted database that carries the old column default.
