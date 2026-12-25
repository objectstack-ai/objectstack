---
'@objectstack/objectql': patch
'@object-ui/components': patch
'@object-ui/fields': patch
---

fix(objectql)!: an exchange rate for the organization's home currency is refused

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill teaches entering rate rows

A row of **Exchange Rates** (`sys_exchange_rate`) says how much of a foreign currency one unit of the home currency buys. A row for the home currency itself was accepted and then never read: an amount in the home currency converts at 1. An administrator who entered one had no sign that it does nothing.

**BREAKING** Creating a rate whose `currency` is the organization's `localization.currency` now answers 400 `VALIDATION_FAILED`, with `invalid_value` on `currency`. So does an update that writes the currency, the rate or the effective date of such a row. Every door answers alike: the form, the REST and batch routes, an import (each line on its own, and its dry run), a flow, a hook and a system write.

Fix: choose a foreign currency, or leave the line out of the file. A feed that lists the home currency at 1 should skip that line; in an import only that line fails.

A row stored before this change stays as it is and is still never read. It can be deleted or given a foreign currency. An organization with no home currency set accepts every currency, as before.

The rate form's currency picker no longer offers the home currency.

<!-- adr-0087: not-required (no-migration-prescription) the change refuses record data, a row of the exchange-rate object; no metadata an author writes is refused or read differently -->
