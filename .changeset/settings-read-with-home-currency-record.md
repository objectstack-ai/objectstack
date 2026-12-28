---
"@objectstack/service-settings": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A settings read no longer waits one more database round trip when the home currency's "nothing recorded" is no longer remembered.

The settings service remembers for two seconds that a database has no recorded home currency. The first read of `localization` after that asked `sys_platform_setting` for the record, waited for the answer, and only then read the settings. On a hosted environment that was one more network round trip on a request every two seconds, a metadata draft save included. Outside a unit of work the record is now read together with the settings, and a recorded currency still answers above them, an `OS_LOCALIZATION_CURRENCY` pin included. Inside the unit of a first stored amount nothing changes: the record, the lock and the settings are read one after another.

A provider given to `SettingsService#registerRecordedValue` is handed an optional third argument, `alongside`, and an existing provider works unchanged.
