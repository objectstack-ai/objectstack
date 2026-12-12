---
'@object-ui/app-shell': patch
---

feat(console): a related list's header action runs with the parent record in scope

Clause-②: no (contract-free route: no published schema key is added; a route that needs one stops and reports)
Metadata-protocol: none

A child object's `list` action, drawn in a related list's header next to New, now knows the record the list sits in. Before, it ran with no context at all, so an action that works on the parent (for example "add indicator rows to this customer" on an account's related tab) could not be offered there without the user picking the same account again.

From a related list on a record page:

- A `lookup` or `master_detail` param whose target is the parent object opens prefilled with the parent's id. A param that already has a default keeps it, and a picker to any other object is still asked.
- A `flow` or `script` action that declares no `params` receives the parent in its run params: the relationship field with the parent's id (for example `crm_account`), plus `parentObjectName` and `parentRecordId`. A flow reads them as input variables.
- An action that declares `params` gets no extra keys, because the server refuses a key such an action does not declare. Declare a lookup param to the parent object instead: it is prefilled, and the flow receives it as an input.

On a custom page, each related list uses its own parent: the relationship field's target object and the list's parent id.

On the child object's own list page there is no parent in scope, and nothing changes: the param is asked, and the run params carry no parent keys. No metadata key was added. Nothing to migrate.
