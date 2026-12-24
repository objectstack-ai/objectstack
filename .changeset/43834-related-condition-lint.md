---
'@objectstack/lint': minor
---

feat(lint): a list view's filter may name a field of the related record, written `<lookup>.<field>`

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #44896 — skills/objectstack-ui/rules/list-views.md

`filter: [{ field: 'account.industry', operator: 'in', value: ['technology'] }]` on a contact list now passes `os validate` / `build` and the publish gate. Before, `list-view-field-dotted` refused every dotted filter key on a lookup. The list sends the condition as one on the related record and never sends the dotted name; the data API still refuses a dotted filter key.

**Declare the platform version.** An app package that uses this form must require this release, `engines: { protocol: '^19.1.0' }`: on an older 19.x console such a list does not open. The check at install compares major versions only, so a 19.0 platform still installs the package. Upgrade the platform before the package.

The rule is that of a related column: one hop, over a `lookup` or `master_detail` that holds one record, to a declared field that is not itself a reference. A formula field of the related object stays refused. So does a field of an object the data API does not list (`enable.apiEnabled: false`, or `enable.apiMethods` without `list`): the server refuses such a condition, and the whole list with it. The sentence names the object and the setting. An object this stack does not hold is not judged. A wrong name now gets the sentence of its own mistake, such as `names no field of "crm_account". Did you mean "industry"?`, where every dotted key got the same one.

Still refused under the same id, because another reader sends the stored filter as it is written:

- a view of `type: 'calendar'`, whose subscription feed queries the filter on the server;
- a view of `sys_audit_log`, which the audit log page reads itself;
- a view that a page of the same stack names anywhere but in a `list-view` block: another block's `dataSource`, a related list's `parentDataSource`, the page's own `record`, or the source of a page written as code;
- a preset of `userFilters.tabs`, and a field of `userFilters.fields`.

A view saved on its own is judged without the pages that name it. A page written as code that names its view through a constant (`view: VIEW`) is not seen either.

No list view that was accepted is refused.
