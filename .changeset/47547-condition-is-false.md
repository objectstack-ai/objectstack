---
"@object-ui/app-shell": patch
---

fix(studio): "is false" on a yes/no field in the condition builder also takes a record where nobody answered the box

Clause-②: no
Metadata-protocol: none

The condition builder in Studio, and in Setup's assignment rules, wrote "is false" as `!record.urgent`. That form fails on an empty box, so the rule passed over every record whose box was never answered, and only the log said so. A new or edited "is false" row now writes `record.urgent != true`, which takes "no" and an unanswered box.

A stored rule with `!record.urgent` still opens as "is false" and keeps its text and its answer until somebody edits that row: to correct one, choose another operator on the row, choose "is false" again, and save.

**Validation rules and hooks.** In a validation rule that blocks a save, or in the condition of a hook that runs before one, `!record.urgent` on an empty box stopped the save with a message that the condition could not be evaluated. With `record.urgent != true` the rule answers as it is written.

**List filters are not changed.** "Equals No" in a list filter still leaves out an empty box; "Does not equal Yes" takes it.
