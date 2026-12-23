---
'@object-ui/plugin-list': patch
---

fix(ui): a time field's filter no longer offers Today and This week

Clause-②: no
Metadata-protocol: none

In the filter panel of a list, a field that holds only a time of day was offered Today, This week, This month and Last 30 days. Picking one put a pair of dates onto the time field. The panel now offers such a field only its two times. A saved filter that already holds one of these choices still shows it and can be removed. Date and date-time fields are offered the same choices as before.
