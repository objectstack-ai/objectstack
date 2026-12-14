---
'@object-ui/console': patch
---

fix(console): a record created from a dialog opens on the organization's time zone and currency

Clause-②: no
Metadata-protocol: none

A create form that an action opens in a dialog (a lookup's "Create new", such as creating a working calendar from the calendar picker in Setup › Holidays & Workday Swaps) now opens a required Time Zone field on the organization's zone, and a record-currency field on the organization's currency, the same as a direct create. These dialogs are drawn beside the page rather than inside it, so they never received the signed-in user's regional defaults and opened those fields blank. The defaults are now read once for every page under Home and the apps, and every dialog those pages open sees them. Dates in those dialogs also render in the served zone. No prop or metadata changed. Nothing to migrate.
