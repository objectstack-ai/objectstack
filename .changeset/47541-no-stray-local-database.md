---
"@objectstack/cli": patch
---

fix(cli): a command that writes leaves no empty local database file beside the database the project declares

In a project that declares its default datasource, such as a PostgreSQL server by `host` and `port`, a one-shot command that writes (`os migrate comment-reactions --apply`, `os plugin trust add`, `os secret rewrap --apply` and the others) wrote to that database and also left `.objectstack/data/objectstack.db` behind, empty or with an empty `sys_packages` table. It could be taken for the real database. Now a local file that was missing stays missing, unless a `datasourceMapping` rule keeps an object in it. `os migrate apply` still creates it, for the package registry, as the page says. What the commands write, print and exit with is as before.

Clause-②: no
Metadata-protocol: none
