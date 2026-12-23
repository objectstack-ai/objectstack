---
"@object-ui/plugin-grid": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(plugin-grid): a list grouped by a lookup names its groups however many there are.

Clause-②: no
Metadata-protocol: none

Above about 600 groups the console asked for the names of all groups in one request, the server refused its address as too long (HTTP 431), and every group header showed a stored record id. The names are now read 200 records at a time, and a read that fails leaves ids on its own groups only.
