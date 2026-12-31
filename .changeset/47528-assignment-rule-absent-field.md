---
"@objectstack/objectql": minor
---

fix(objectql): an assignment rule reads a field the new record leaves out as empty

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: none — the formula skill already says that `has(record.f)` is always true on a server record and that an empty field is asked with `null`

The condition of an assignment rule failed when the new record did not carry a field it names, so a rule such as "Priority is empty" matched a record that sent the field as `null` and skipped one that left it out. A public form leaves out every field the visitor did not fill, so its submissions met this most. Both now answer the same, as they do once the record is stored.

| Condition, on a new record that leaves `priority` out | Before | Now |
|:---|:---|:---|
| `record.priority == null` | fails, does not match | matches |
| `record.priority != 'high'` | fails, does not match | matches |
| `!has(record.priority)` | matches | **does not match** |
| `has(record.priority)` | does not match | **matches** |

**Rewrite a condition that asks `has()`.** `has(record.priority)` is now true for every field the object declares except one whose value comes later, such as a record number, a formula or the owning company, also where it is empty, as it already was where the record sent `null`. A rule with `!has(record.priority)` took the records that left the field out and now takes none of them, without a warning. Write `record.priority == null` for `!has(record.priority)`, and `record.priority != null` for `has(record.priority)`.

**Check your rules after the upgrade.** A rule that asks "is empty" or "is not" can now take new records it used to skip, before a later rule or before they were left without an owner. Records that exist already are not routed again. To find submissions that were skipped, open the object's list and filter Owner by "is empty". Those that "In a queue" shows too are waiting in a queue; select the others and give them to a person or a queue with "Change Owner". A yes/no field nobody answered is empty, not "no": `record.urgent != true` takes both, and `!record.urgent` still matches neither and logs one warning.
