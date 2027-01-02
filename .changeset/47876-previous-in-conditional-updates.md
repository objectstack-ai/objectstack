---
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(objectql): a flow no longer starts twice when an update by condition overlaps another save

Clause-②: no
Metadata-protocol: none

- After an update by a condition (`multi: true`, and each entry of `updateEach`), `ctx.previous` in an `after*` hook and `previous` in a flow are the record as the write replaced it, as after an update by `id`. A flow that starts when a field changes starts for the save that changed it, and the history credits that save.
- Where an `after*` hook or a flow listens, an update by a condition that matches one record makes one read more, in a transaction; so does each `updateEach` entry that is written by itself. An update of several records sends as many statements as before, and one that nothing listens to is unchanged.
- On a database without row locks (remote Turso / libSQL, MongoDB, the memory driver, an external object) the records are read once more right before the write, so a save that lands between the two can still be missed.
- On a driver that hands out its own nested values, such as the memory driver, a `before*` hook that edits `ctx.previous` in place no longer changes the recorded old value.
