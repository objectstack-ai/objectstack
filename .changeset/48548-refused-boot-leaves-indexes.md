---
'@objectstack/runtime': patch
'@objectstack/objectql': patch
---

fix(runtime): a server start that is refused because the database has not been switched to protocol 19 leaves its indexes as they were, also when the app declares a second datasource

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill describes the protocol 19 start-up check or the engine's start-up events

On an app that declares a second datasource or registers a second database driver, `os serve` and `os dev` compared and changed the indexes first and refused the start afterwards, while the output said that nothing is written. On a database from an 18.0 pre-release, a development start replaced five unique indexes that way. No row was changed. The start is now refused before that work. Once `os migrate protocol --to 19 --apply` has run, the next start brings the indexes up to date, as before.

`@objectstack/objectql` exports `OBJECTQL_ROUTING_SETTLED_HOOK` (`objectql:routing-settled`): an event that a start fires once, when every `datasourceMapping` rule is installed and before the first change to a database's tables.
