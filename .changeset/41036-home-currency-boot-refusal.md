---
'@objectstack/service-settings': patch
'@objectstack/cli': patch
---

fix(service-settings)!: the server refuses to start when the home currency in force is not the one the stored amounts were converted into

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes and no stored row is rewritten; what narrows is the set of boots that go ahead, an environment variable with no metadata form the migration ledger could convert; the one public addition is the optional SettingsServicePlugin option runPlatformMigrations -->

**BREAKING** a boot whose home currency in force differs from the one recorded at first use is now refused; before, it started and served the stored amounts under the wrong currency. No setting restores the old behaviour.

The home currency (`localization.currency`) is locked once an exchange rate or a home-currency amount uses it, but only a settings save met that lock. A change of `OS_LOCALIZATION_CURRENCY` between two restarts of the same database went through silently: every stored home amount and every total kept its number under the new code, unconverted, new amounts were converted with exchange rates stated against the old currency, and nothing recorded which currency the stored amounts were in.

Now the platform records, per organization, the home currency in force the first time it is used: the first exchange rate, the first row inserted into an object that declares a home amount, or the first server boot at which either exists (an object that declares a home amount counts as a use from that boot on, rows or not). Rows that belong to no organization are recorded for the deployment as a whole. The boot log names each currency it records. Each insert of an exchange rate or of a home-amount row is followed by one keyed read of the organization's record, off the write path, once the write has committed. At every boot, each recorded currency must be the one in force. If it is not, whether the pin was changed, removed, or added over a different stored value, the server stops with a message that names the recorded currency and the fix for where the value in force comes from: set `OS_LOCALIZATION_CURRENCY` back to it (or remove the pin, if the saved setting already holds it) and restart. To run in another home currency, start on a fresh database.

- The check runs before the boot's own writers: a pin that differs from the record stops the boot when the settings service starts, and a write of an exchange rate or a home amount made earlier in the boot is refused.
- While a boot is held this way, every insert and update is checked first, so an update by condition (`multi: true`) of any object reads its matching rows and is refused past 10,000 of them. That lasts, under a pin, until the settings service starts (for a CLI schema command, which does not start it, until the first insert or update whose hooks run and the check that write starts finds no record differing; under a pin that differs from a record, for the whole process), and without one, from the moment stored settings are readable until the boot completes.
- A fresh database, where nothing uses the currency, starts under any value, as before.
- A boot never drops a record, including a boot that composes fewer packages: their tables still hold the converted amounts. A record is dropped when the change is made on purpose with nothing using the currency: the organization's last exchange rate deleted, or a new home currency saved in Settings, which the lock allows only then. The server log names each record dropped.
- A database whose last package declaring a home amount was removed keeps its record, so changing the `OS_LOCALIZATION_CURRENCY` pin there needs a fresh database (follow-up #42068).
- With no `OS_LOCALIZATION_CURRENCY` pin, a boot reads the setting once per recorded organization, so boot time grows with the organization count (follow-up #42069).
- A host that replaced the built-in settings manifests, and so has no `localization.currency`, is not checked.
- A data engine that offers no `find`, `count` or `aggregate` now stops the boot, where before the server started: the check cannot read the record through it.
- No setting or option lets a mismatched boot go ahead.
- A one-shot CLI command that starts the settings service checks the same way and refuses a mismatch, but writes no record: those commands change only what their operator confirmed, so recording is left to the next server boot. `os migrate plan`, `os migrate apply` and the other schema commands compose the settings service without starting it and are not refused at boot; under an `OS_LOCALIZATION_CURRENCY` pin that differs from a record, a write of an exchange rate or a home amount they make is refused.

Upgrading: on a database already in use, the first server boot after this release records the currency in force at that boot. If the currency was changed before that boot, the change cannot be detected, and the amounts stay as they are.

Migration: what an operator sees, and the fix. When `OS_LOCALIZATION_CURRENCY` (or its absence) does not match the home currency recorded for an organization, the server exits at boot, before it serves a request, with a message naming the organization, the recorded currency and the one in force. The one-line fix is to set `OS_LOCALIZATION_CURRENCY` to the recorded currency (for example `OS_LOCALIZATION_CURRENCY=USD`) and restart. A one-shot CLI command reads the same variable and is refused the same way, so its environment needs the same pin as the server's; `os migrate` run in production mode does not read `.env.development`, so set the pin in `.env`, `.env.production` or the shell. Running in a different home currency needs a fresh database.
