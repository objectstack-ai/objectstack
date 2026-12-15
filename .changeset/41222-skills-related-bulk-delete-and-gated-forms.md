---
'@objectstack/skills': patch
'@objectstack/lint': patch
---

fix(skills): objectstack-ui and objectstack-data teach three refusals the platform already makes; `form-required-in-gated-section` says what a hidden user cannot do

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no rule accepts or refuses anything it did not before.

**Skills.**

- **A related tab's bulk delete needs `bulk`.** The bulk delete on a related tab is one batch write, offered only when the child object serves `bulk`, exactly as the tab's Add is. `objectstack-data` `rules/relationships.md` names it beside Add, says each row's own delete stays, and says an object declaring no `apiMethods` keeps both. `objectstack-ui` `rules/list-views.md` names the lost bulk delete beside the lost Add.
- **A dotted grouping path on a kanban or a gallery.** `list-view-field-dotted` refuses a dotted path at a gallery's grouping levels and at a kanban's first level (its swimlane), as it does on a grid. `rules/list-views.md` says so and gives the way out: group by the lookup itself, one group per related record under its title.
- **A required field hidden from some users on a form.** `rules/list-views.md` teaches `form-required-in-gated-section`: a field the object requires with no default must not sit under a `visibleWhen` that reads the acting user (`current_user`, `user`, `ctx`, `os`), on its section or on its own `{ field, visibleWhen }` member entry. It names the four remedies and says why `requiredWhen` is not one.

Each sentence is paid for by deleting restatement in the same file, so no token ceiling moves.

**`@objectstack/lint`.** The `form-required-in-gated-section` message and its `os explain` text said a user the predicate hides the field from "cannot submit" the form. That was wider than the hazard: such a user cannot create a record with the form, while an edit of a record that already holds the value is not refused, because an update may leave a required field alone. Both texts now say that. The refusal, its location and its remedies are unchanged.

**Docs.** `content/docs/ui/forms.mdx` no longer says that any placement in a section not gated on the user clears the refusal: the placement counts only when its own member entry is not gated on the user either, and the `{ field, visibleWhen }` entry is described as a refused shape with its remedies. The `form-required-in-gated-section` row of `content/docs/deployment/validating-metadata.mdx` names the member-entry shape.
