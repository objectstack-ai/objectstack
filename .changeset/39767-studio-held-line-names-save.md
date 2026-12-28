---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(app-shell): Studio's flow page, the Actions and Validations tabs of an object, and an item's own edit page no longer promise an automatic save. While a step, a new action or a new rule still needs an input, the line above it now says to fill it in and press Save, which is what those pages do. The hint under the empty input itself, on a flow step, a rule and a dashboard widget, now says that nothing is saved until it has a value.

Clause-②: no
Metadata-protocol: none
