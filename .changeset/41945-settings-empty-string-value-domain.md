---
'@objectstack/service-settings': patch
---

fix(settings): a blank string on a key that declares a value domain is refused at save, and `null` stays the clear

Clause-②: no
Metadata-protocol: none

`PUT /api/settings/localization` with `{"timezone": ""}` used to answer 200 and store the empty string as the effective value at its scope. The settings page then showed an empty zone as overriding the default, while every request still ran in `UTC`, because the localization context reads a blank zone as unset. The same held for `default_country`, `currency`, and Company's `country`: every key that declares a `valueDomain`.

Such a key now refuses an empty or whitespace-only string with `400 SETTINGS_VALIDATION`. The field error is `value_domain` with `constraint.valueDomain`, the same answer a value outside the standard gets. Nothing is stored, and the previous value stays in force.

To clear one of these keys, send `null` (or leave the key out). The Settings page already sends `null` when a box is emptied, and `null` falls back to the next layer of the cascade (for `timezone`, the `UTC` default). A blank `OS_*` override for such a key was already ignored, and still is.
