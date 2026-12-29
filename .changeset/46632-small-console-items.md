---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
---

Six small repairs in the Console.

- `Create new "ACME"` in a lookup picker opens the create form with ACME as the name. A name the system makes (a number, a formula, a template of several fields) is not filled in, nor is one the form leaves out or shows on a condition.
- A money field the person only passes through no longer hands its value back, so inline edit does not save a field nobody changed. An amount is rounded to the currency's decimals only after typing.
- An object list whose view bar carries the page's buttons names its object once between 640 and 767 px, not twice.
- A change in the activity feed shows several options by their labels and money in its currency: `Frontend, Backend` and `$1,234.50`, not `frontend,backend` and `1234.5`. Where a change is smaller than the currency's decimals, both amounts are drawn as stored.
- An object with `enable.feeds: false` no longer offers the empty Discussion filter in the activity stream.
- Email, URL, phone and file links are readable on the dark theme (contrast 7.3 to 1, was 3.7 to 1).

Clause-②: no
Metadata-protocol: none
