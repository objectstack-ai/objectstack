---
'@objectstack/objectql': patch
'@objectstack/plugin-sharing': patch
---

perf(objectql,plugin-sharing): saving a record that sharing rules cover, and several records in one request, cost fewer database round trips

Clause-②: no
Metadata-protocol: none

- A save asks the database once for the sharing rules of its object, and once for what those rules have shared of the record, however many rules there are. Before, it was two reads for the rules and one more for each rule.
- Inside one web request, the business units that decide which company owns a new record are read once. A change to them that goes through this server, a raw database command included, is seen by the next record of the same request. A change made by another server process is seen by the next request, or by the same one after at most 30 seconds. A raw command that names the transaction of `engine.transaction` is seen when that transaction commits, or up to 30 seconds later when the transaction goes on for more than 30 seconds after the command.
