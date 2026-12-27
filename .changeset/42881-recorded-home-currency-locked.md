---
'@objectstack/service-settings': patch
---

fix(service-settings)!: a recorded default currency refuses every change while its record stands, and the page says why

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted metadata value changes and no stored row is rewritten; what narrows is one settings save, a change of localization.currency while the database holds a home-currency record, which the migration ledger has no form to convert -->

**BREAKING** once the database has recorded an organization's home currency, saving another default currency, or clearing it, is refused with `400 SETTINGS_VALIDATION`, even when no installed app and no exchange rate uses the currency any more. Before, that save was accepted. No setting restores the old behaviour.

After an app that stores home-currency amounts was uninstalled with its data kept, Setup → Localization showed Default currency as "Locked by env" although no environment variable was set, while the settings API accepted another currency. Amounts already converted then read in the wrong currency once the app was installed again.

Now the page and the save give one answer:

- **The save** is refused with the reason: this database has recorded the currency its amounts were converted into. The field error carries `constraint: { lockedBy: 'recorded' }`. While something uses the currency, the refusal is `lockedBy: 'in_use'`, as before. Saving the value already in force still passes.
- **The page** states the same reason at its top, in all eleven settings languages, and the field no longer reads "Locked by env".
- **The way out it names is corrected.** Where an app's home-currency amount holds the lock, the page now says to uninstall that app together with its data once such amounts are stored.

A record still ends by itself in two cases, as before: the last exchange rate is deleted, or an app is uninstalled together with its data, with nothing else using the currency.

Migration: to run in another home currency while a record stands, start with a new database.
