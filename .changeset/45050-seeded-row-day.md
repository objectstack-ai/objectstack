---
'@objectstack/service-settings': patch
'@objectstack/runtime': patch
'@objectstack/plugin-auth': patch
---

fix(service-settings,runtime): a row an app seeds at boot is stamped with the organization's time zone and language

Clause-②: no
Metadata-protocol: none

An app's seed loads while the server starts, and until now the settings service could not read its database yet at that moment. A hook on a seeded row was handed UTC as `ctx.timezone` and the default language in `ctx.text`, whatever Settings said, so the row could store the wrong day. A field default or a roll-up that reads the time zone was wrong in the same way. A seeded row now carries what a row added by hand in the same minute carries, and the boot no longer logs `Pre-bind READ of namespace 'localization'` for it. The seed still loads at the same moment. Rows already stored are not changed.

- A plugin that writes a setting while plugins start, after the settings plugin has started, now has it stored. It was refused with `SETTINGS_ENGINE_NOT_BOUND`. A write from a plugin's `init()` is still refused.
- On a database without the settings tables (schema sync turned off, migration not run), a seeded row whose hook reads the time zone is now refused and named in the server log, where it was stored with the UTC day; adding that row by hand is already refused there. The next start after the tables exist seeds it.
