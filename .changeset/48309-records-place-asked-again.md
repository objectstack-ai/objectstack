---
"@objectstack/objectql": patch
---

fix(objectql): a package's default datasource that could not be read once is asked again, also when nothing is refused

Clause-②: no
Metadata-protocol: none

- A package created at runtime names a `defaultDatasource`, every object of it has records in the default database, and one has records in both. Where the named database could not be read at the one moment the server asked, that object was served from the default database until the next connect, install, save or restart, and new records went there. A request to such an object now asks again, beside the request and at most once in five seconds. Once the question is answered, requests ask nothing.
- The sentence in `defaultDatasourceNotFollowed` and in the log names the safe order, as the guide does: stop every server process, move the records, remove them from the default database, and start again. Before, it said to move them and restart.
