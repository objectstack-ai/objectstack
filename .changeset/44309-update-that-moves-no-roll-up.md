---
"@objectstack/objectql": patch
---

An update that cannot move a roll-up `summary` no longer recomputes it or writes the parent.

Clause-②: no
Metadata-protocol: none

Every update of a child used to run each summary of its parent and write the parent row, whatever the update changed. Now an update recomputes a summary only when it writes the summed field (or a field that one is computed or converted from), the relationship field, or a field the summary's `filter` reads. This holds for an update by id, an update by condition and a bulk update.

What an app can notice: when no summary can move, the parent row is not written. Its `updated_at` stays, and its `afterUpdate` hooks, record-triggered flows, audit entry and change event do not run. A hook or flow that should run on every edit of a line belongs on the line's own object.

A stored total that is already wrong is put right by the next child write that can move it, even one that writes the value the field already has. An edit of an unrelated field no longer does so.

Still recomputed by every update: a summary whose `filter` reads through a reference or holds a placeholder such as `{today}`, one that reads a formula field or `updated_at`, and one over an external object. Insert and delete are unchanged.
