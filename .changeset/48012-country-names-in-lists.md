---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
---

fix(ui): a country code reads as the country's name in lists, groups and filters

Clause-②: no
Metadata-protocol: none

- A text field with `valueDomain: 'iso_3166_alpha2'` shows the country's name in the reader's language in list cells, cards, related lists, dashboard tables and the record page, under the name the form shows. Before, only the form did; everywhere else read `FR`. A value that is no country code is shown as stored.
- The record page follows the form for every text field with a `valueDomain`. A country code is edited in place with the country picker, and a currency code (`iso_4217_currency`) reads "EUR — Euro" and is edited with the currency picker. Before, both were plain text boxes that took any text and let the server refuse it, and the currency read "EUR".
- Grouping by such a field heads each group, and each kanban swimlane, with the country's name. Grid groups are ordered by that name.
- A filter on such a field offers the country list, searched by name, English name or code, and still stores the code. It takes the operators of a select; a saved filter that searches part of the text keeps working.
