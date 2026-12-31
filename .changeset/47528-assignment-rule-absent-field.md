---
"@objectstack/objectql": patch
---

fix(objectql): an assignment rule reads a field the new record leaves out as empty

Clause-②: yes (widening)
Metadata-protocol: none

The condition of an assignment rule failed when the new record did not carry a field it names, so a rule such as "Priority is empty" matched a record that sent the field as `null` and skipped one that left it out. A public form leaves out every field the visitor did not fill, so its submissions met this most. Both now answer the same, as they do once the record is stored.

**Check your rules after the upgrade.** A rule that asks "is empty" or "is not" can now take new records it used to skip, before a later rule or before they were left without an owner. Records that exist already are not routed again. To find submissions that were skipped, open the object's list and filter Owner by "is empty". Those that "In a queue
Show only records waiting in a queue for someone to claim them" shows too are waiting in a queue; select the others and give them to a person or a queue with "Change Owner". A yes/no field nobody answered is empty, not "no": `record.urgent != true` takes both, and `!record.urgent` still matches neither and logs one warning.
