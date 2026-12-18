---
'@objectstack/service-settings': patch
---

fix(service-settings): the server refuses to start when the home currency in force is not the one the stored amounts were converted into

Clause-②: no
Metadata-protocol: none

The home currency (`localization.currency`) is locked once an exchange rate or a home-currency amount uses it, but only a settings save met that lock. A change of `OS_LOCALIZATION_CURRENCY` between two restarts of the same database went through silently: every stored home amount and every total kept its number under the new code, unconverted, new amounts were converted with exchange rates stated against the old currency, and nothing recorded which currency the stored amounts were in.

Now the platform records, per organization, the home currency in force the first time it is used (the first exchange rate, or the first row of an object that declares a home amount). At every boot, an organization whose currency is used must have that same currency in force. If it does not, whether the pin was changed, removed, or added over a different stored value, the server stops before serving anything, with a message that names the recorded currency and the fix: set `OS_LOCALIZATION_CURRENCY` back to it and restart. To run in another home currency, start on a fresh database.

- A fresh database, where nothing uses the currency, starts under any value, as before.
- Once nothing uses the currency any more (no exchange rate, no object declaring a home amount), the record is dropped, the same way the settings lock lifts.
- No setting or option lets a mismatched boot go ahead.

Upgrading: on a database already in use, the first boot after this release records the currency in force at that boot. If the currency was changed before that boot, the change cannot be detected, and the amounts stay as they are.
