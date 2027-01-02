---
"@objectstack/rest": patch
---

fix(rest): the app menus open sooner where the database is far away

Clause-②: no
Metadata-protocol: none

Before it serves the app menus, the server reads every dashboard and report they name, and the datasets behind them, to leave out the entries a person may read nothing of. It keeps what it read for up to 30 seconds. It read them one after another, so with a remote database each dashboard in the menus made the next request after that wait longer. They are now read at the same time. Who is served which entry does not change.
