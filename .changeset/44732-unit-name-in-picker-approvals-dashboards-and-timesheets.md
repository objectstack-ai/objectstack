---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-timesheet': patch
---

fix(ui): a quantity shows its unit in the record picker, approvals, dashboards and timesheets

Clause-②: no
Metadata-protocol: none

- **A quantity shows its unit in four more places.** A quantity with `unitMode: 'record'` drew a bare number in these places. It now draws the number with the unit's name (`18.50 kilogram`):
  - the record picker: its table and the options under a lookup field, also when the unit's own column is not shown;
  - an approval request: the submitted values and both sides of a changed value;
  - a dashboard's record table and the drawer a row opens;
  - a timesheet's row headings.
- **The unit's name instead of its code.** In the same places, a field that a quantity points at with `unitField` prints the unit's name (`kilogram`) instead of the code (`KGM`). A dashboard's record table is the exception: its unit column still prints the code.
- **What stays the same.** A reader who may not read the unit field sees the number alone. Currency, percent and plain numbers are unchanged. A record opened by a share link still shows the number without its unit.
