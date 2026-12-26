---
'@objectstack/objectql': patch
---

perf(objectql): a save of several records writes the totals of up to eight parents at the same time

Clause-②: no
Metadata-protocol: none

After an insert, an update or an import of many child records, the roll-up totals of each parent record were written one parent after the other. On a remote database every write waits for the network, so sample data with many parent records installed slowly. Up to eight parents are now written at the same time. The totals are the same.

They are still written one after the other where the write of one parent can reach another:

- inside a transaction;
- when a parent object has a total above it;
- when the app has a hook from its metadata, a hook or a middleware registered for the parent object by name, or a record-triggered flow on the parent's update;
- when a hook on that update asks for the write's transaction (`requireTransaction`);
- when a total, or a stored field computed on the same write, must be unique;
- when a rule of one parent can read the total of another, directly or through the objects between them.

A hook registered in code for every object, with no object named, does not hold the parents back. It can run for several parents at the same time, as it already does for two requests at the same time.
