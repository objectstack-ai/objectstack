---
'@objectstack/service-settings': patch
---

fix(service-settings): uninstalling the last app that uses the home currency, with its data, frees the currency again

Clause-②: no
Metadata-protocol: none

The home currency recorded in the database stayed after a running environment uninstalled the last package that declares home-currency amounts, even when the uninstall dropped that package's tables and nothing else used the currency. A later change of `OS_LOCALIZATION_CURRENCY` was then refused at boot, and the only way out was a fresh database.

The record now follows the data. At the end of an uninstall that withdraws objects declaring a home amount, each recorded home currency is dropped when those objects' tables hold no rows any more and nothing else uses the currency (no exchange rate, no other object declaring a home amount). The next use records the currency in force then, and a changed pin boots.

An uninstall that keeps the tables with their rows (`keepData`) keeps the record, and a pin that differs is still refused at boot, as before. An exchange rate still recorded keeps it too. Every uninstall door runs this step: `DELETE /api/v1/packages/:id`, the protocol's `deletePackage`, and the local marketplace uninstall.
