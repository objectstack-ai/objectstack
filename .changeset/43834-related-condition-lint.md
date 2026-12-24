---
'@objectstack/lint': minor
---

feat(lint): a list view's filter may name a field of the related record, written `<lookup>.<field>`

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md

`filter: [{ field: 'account.industry', operator: 'in', value: ['technology'] }]` on a contact list now passes `os validate` / `build` and the publish gate. Before, `list-view-field-dotted` refused every dotted filter key on a lookup. The list sends the condition as one on the related record and never sends the dotted name; the data API still refuses a dotted filter key.

**Declare the platform version.** An app package that uses this form must require this release, `engines: { protocol: '^19.1.0' }`: on an older 19.x console such a list does not open. The check at install compares major versions only, so a 19.0 platform still installs the package. Upgrade the platform before the package.

The rule is that of a related column: one hop, over a `lookup` or `master_detail` that holds one record, to a declared field that is not itself a reference. A formula field of the related object stays refused. Still refused under the same id, because another reader sends the stored filter as it is written:

- a view of `type: 'calendar'`, whose subscription feed queries the filter on the server;
- a view that a page block other than `list-view` names in its `dataSource.view`, where the page is in the same stack;
- a preset of `userFilters.tabs`, and a field of `userFilters.fields`.

No list view that was accepted is refused.
