---
'@objectstack/service-settings': patch
---

fix(service-settings): a job is told the recorded home currency of the only organization

Clause-②: yes (widening)
Metadata-protocol: none

The platform records an organization's home currency at its first use, and answers it from then on, also after `OS_LOCALIZATION_CURRENCY` is removed. A caller that names no organization, such as a scheduled job, was not told it: its `ctx.currency` was empty while every signed-in person's was right, so a job that works with amounts could do nothing without an error.

Such a caller now reads the record of the only organization, found the same way the stored settings are. The deployment's own record, kept for rows that belong to no organization, still comes first. With several organizations, or behind a tenancy wall, it is told no organization's record, as before.

On an installation with one organization, `OS_LOCALIZATION_CURRENCY` can be removed once the currency is recorded.
