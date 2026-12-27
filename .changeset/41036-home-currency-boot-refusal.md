---
'@objectstack/service-settings': patch
'@objectstack/cli': patch
---

fix(service-settings)!: the home currency recorded in the database decides what amounts are converted into, and a differing `OS_LOCALIZATION_CURRENCY` pin refuses the boot

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes and no stored row is rewritten; what narrows is the set of boots that go ahead, an environment variable with no metadata form the migration ledger could convert; the public additions are the optional SettingsServicePlugin option runPlatformMigrations and SettingsService.getCascade / registerRecordedValue -->

**BREAKING** once a database has recorded its home currency, `localization.currency` answers that recorded value, above `OS_LOCALIZATION_CURRENCY` and the saved setting, and a boot whose `OS_LOCALIZATION_CURRENCY` pin differs from it is refused. Before, a changed pin silently relabelled every stored home amount. No setting restores the old behaviour.

The home currency (`localization.currency`) is locked once an exchange rate or a home-currency amount uses it, but only a settings save met that lock. A change of `OS_LOCALIZATION_CURRENCY` between two restarts of the same database went through silently: every stored home amount and total kept its number under the new code, unconverted, and new amounts were converted with exchange rates stated against the old currency.

Now the database decides:

- **The record.** The first time an organization's home currency is used (its first exchange rate, or the first row of an object that declares a home amount), the currency in force then is recorded once, per organization; rows that belong to no organization are recorded for the deployment. A server boot that finds the currency used with nothing recorded records it then, and the boot log names it.
- **The record wins.** Every read of `localization.currency` answers the recorded currency where one exists: the conversion of a new amount when it is written, including writes made while the server is still starting and by one-shot CLI commands, the request localization, and the settings page. The settings answer is `locked`, with a `lockedReason` saying the amounts were converted into that currency and that `OS_LOCALIZATION_CURRENCY` and the saved setting no longer change it.
- **The boot comparison.** At boot, an `OS_LOCALIZATION_CURRENCY` pin is compared once with every record. A pin that differs stops the server before it serves, naming the organization, the recorded currency and the fix. Without a pin there is nothing to compare: the recorded currency applies.
- **The lift.** A record is dropped when the change that ends its use is made with nothing using the currency: the organization's last exchange rate deleted. Saving another currency in Settings does not drop it: while a record stands, that save is refused. The next use records the currency in force then.
- A fresh database, where nothing uses the currency, starts under any value, as before.
- A one-shot CLI command that starts the settings service refuses a differing pin the same way, and writes no record at boot. `os migrate plan`, `apply` and the other schema commands do not reach that check; their writes convert into the recorded currency.
- Known limits: a record written or dropped by another server process over the same database is seen here at the next boot; a database whose last package declaring a home amount was removed keeps its record; a host that replaced the built-in settings manifests, and so has no `localization.currency`, is not checked.

Upgrading: on a database already in use, the first server boot after this release records the currency in force at that boot. A change made before that boot cannot be detected, and the amounts stay as they are.

Migration: when `OS_LOCALIZATION_CURRENCY` does not match the home currency recorded in the database, the server exits at boot with a message naming the organization, the recorded currency and the pinned one. The one-line fix: set `OS_LOCALIZATION_CURRENCY` to the recorded currency (for example `OS_LOCALIZATION_CURRENCY=USD`), or remove it, and restart. Running in a different home currency needs a fresh database.
