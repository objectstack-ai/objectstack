---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(plugin-form): a document total is the total of what its lines store, also for a person who may not edit every field of the lines

Clause-②: yes (widening)
Metadata-protocol: none

For a person whose field permissions refuse an edit on one field of the lines, the line grid could show and save a total that the stored lines do not add up to. Now:

- Picking a record never fills a field the person may not write, whether the grid draws that field, keeps it in the column chooser or does not list it. **Duplicate** follows the same rule.
- An amount the grid works out, and the person may not write, keeps its stored value on the line and in the total. An amount the server works out itself (a field with an `expression`) still follows the line as it is typed.
- **Duplicate** gives a full copy to a person who may add lines and not edit them. A copy is a new line, so it asks the right to create.

For a person with all rights nothing changes.

New and optional for code that mounts the grid itself: `GridField` takes a `fieldAccess` prop, of the new exported type `LineFieldAccess`, and `computeRow` takes it as a last argument. Without it the grid works as before.
