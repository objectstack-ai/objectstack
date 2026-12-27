---
"@object-ui/app-shell": patch
"@object-ui/plugin-dashboard": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A choice field's value is now picked from its options, by label, and stored as the option's value in four designers that took it as free text: an app menu entry's URL filter, the values a flow writes when it creates or updates a record, a dataset's scope and measure filters, and a dashboard's global filter that declares no type (or a `select` that declares no options). A label typed there matched no record. A stored value that is not one of the options is still shown and saved as it is.
