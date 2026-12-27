---
'@objectstack/skills': patch
---

Clause-②: no
Metadata-protocol: none

Four corrections to the published skills, each with a new eval case.

The `objectstack-api` skill names both export doors. `POST /api/v1/data/{object}/export` takes the parameters of the `GET` in a JSON body and answers the same file: it is the door for a filter too long for a URL (`431`). A parameter in the address of the `POST` is refused `400 VALIDATION_ERROR`, and `client.data.export()` chooses between the two by length.

The `objectstack-ui` skill says that a rule of a list view's own `filter` may name one field of a related record, `{ field: 'account.industry', operator: 'in', value: ['technology'] }`, under the rule of a dotted column and on a view of any kind but a calendar, and lists what `list-view-field-dotted` still refuses.

The `objectstack-i18n` skill's key map names `queues`: a queue the stack declares takes `{name}.label` and `{name}.description`. A queue an organization authors is a `sys_queue` row and no bundle key reaches it.

The `objectstack-automation` skill says that the out-edge of an `approval_revise` step is labelled exactly `resubmit`, never translated, and that publish refuses (`flow-approval-decision-unrouted`) a window whose out-edges carry labels and not that one. The revise-loop eval scores it.

No size ceiling moved. Each of the four files stays at its size: illustrations and restatements whose fact stands elsewhere in the same file left, and so did the padding that aligned comments and tables.
