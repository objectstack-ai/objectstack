---
'@object-ui/fields': patch
'@object-ui/cli': patch
'@objectstack/service-messaging': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A notification template's `locale` field now declares the new `locale-tag` widget, which `@object-ui/fields` registers as `field:locale-tag`. On the record form it is a pick-or-type list: it suggests the languages the deployment ships, read from the organization's Localization settings (`GET /api/settings/localization`), each by its own name beside its tag, with the organization's language first. It still stores any tag the field accepts, up to the field's `maxLength` (16 on a template), and a stored tag outside the list is shown as written. It fills nothing in: a new template still defaults to `en`. The settings page is for administrators, so for anyone else, or when the read fails, the field is the plain text box it was. Any `text` field that stores a language tag may declare the widget; a host that does not register it shows the text box. `objectui check` now knows the `field:locale-tag` type.
