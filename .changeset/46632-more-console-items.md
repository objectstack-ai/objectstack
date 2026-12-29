---
"@object-ui/app-shell": patch
"@object-ui/console": patch
"@object-ui/data-objectstack": patch
"@object-ui/fields": patch
"@object-ui/plugin-grid": patch
---

Small repairs across the Console:

- After a lost connection, the "Connection Error" banner goes as soon as the server is back. While it is up, a page in view asks the server after 2, 4 and 8 seconds, then every 15 seconds, and at once when the browser is online again.
- After an expired session, signing in opens the page that was clicked. For a dashboard it opened the page before it.
- On a phone, the slider, Change Owner and a record page's link to another record take a tap 44 px high, and the bottom bar shows Approvals only where the deployment runs approvals.
- The app's icon in the top bar is no longer covered by the Preview chip between 640 and 767 px. Where a report's name and the chip do not both fit, the name stays.
- A context selector in an app's menu that reads the records of an object lists them; the list stayed empty.
- A list no longer asks the server for the objects of the app's menu that the person may not read.
- The API Console offers `$orderby`, which the server takes, in place of `$sort`.
- Import suggests Company for a column headed 公司, and Organization for 组织.

Clause-②: no
Metadata-protocol: none
