---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-timesheet': patch
---

fix(ui): a quantity shows its unit in the record picker, approvals, dashboards and timesheets

Clause-②: no
Metadata-protocol: none

- **A quantity shows its unit in four more places.** A quantity with `unitMode: 'record'` drew a bare number in these places. It now draws the number with the unit's name (`18.50 kilogram`), as a list does:
  - the record picker: its table and the options under a lookup field, also when the unit's own column is not shown;
  - an approval request: the submitted values and both sides of a changed value. The old value shows a unit only when the request shows that the record's unit did not change after the save; otherwise the old number stands alone;
  - a dashboard's record table and the drawer a row opens;
  - a timesheet's row headings.
- **The unit's name instead of its code.** In the same places, a field that a quantity points at with `unitField` prints the unit's name (`kilogram`) instead of the code (`KGM`). An option under a lookup field leaves the unit field out when the quantity beside it already names the unit.
- **A fixed unit on dashboards.** A quantity with `unitMode: 'fixed'` now shows its unit in a dashboard's record table and in the drawer. A quantity of either mode also follows the field's `scale` and `useGrouping` there.
- **The unit picker in a timesheet.** "Add row" opens the unit picker for a field that a quantity points at with `unitField`; it was a plain text box.
- **What stays the same.** A reader who may not read the unit field sees the number alone. Currency, percent and plain numbers are unchanged. A record opened by a share link still shows the number without its unit.
