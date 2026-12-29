---
'@objectstack/objectql': patch
---

fix(objectql): an `afterFind` hook that would not run on a read no longer limits a filter through its object to 1,000 records

Clause-②: no
Metadata-protocol: none

A list or a report filtered by a field of a related object, such as order lines by the status of their order, was refused with `INVALID_FILTER` / 400 as soon as more than 1,000 orders matched, when the order had any `afterFind` hook. That held even for a hook whose `condition` is false for every read.

The engine now asks, for exactly the read it would send for the related ids, whether a hook would run on it:

- **The condition is false there:** the hook does not count. The filter runs inside the one statement and has no limit on how many related records match.
- **The hook runs there:** nothing changes. It narrows what the filter finds, and past 1,000 related records the filter is refused, never cut off. The same holds for a hook with no `condition`, for one a plugin registers in code, and for one whose condition cannot be evaluated on that read.

**What to do with a hook that only fills in a value for a page:** give it a condition that says when the value is asked for, such as ``condition: P`!has(record.ast.fields) || 'margin' in record.ast.fields` ``. The read of the related ids then goes on without the hook. Give no such condition to a hook that hides records or values.

One thing costs more than before: where a hook's condition holds, the related object's `beforeFind` hooks and read middleware run twice for such a filter, once to plan it and once to read the ids.
