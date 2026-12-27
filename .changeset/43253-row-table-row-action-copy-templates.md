---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

feat(lint)!: `objectstack validate`, `compile` and the publish of a page refuse a `row-table` row action whose `confirmText` or `successMessage` names a value it cannot show

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the holes each of these keys reads are already taught in `skills/objectstack-ui/rules/actions.md`, and they are the same here

<!-- adr-0087: registered row-table-row-action-copy-templates-refused -->

**BREAKING** narrowing of `objectstack validate`, `compile` and the publish of a page. The console fills `confirmText` and `successMessage` on a `row-table` block's `properties.rowActions[]` entry as `{{ }}` templates, but no check read them. A page could be published with a hole over a value the console does not have, and the person who clicked read a question or a success message with a blank in it. The same sentence on an object's action, an `action:button` or an `action:menu` member was already refused. The same check now reads these entries too, wherever the block sits on the page.

- FROM: the page passed with no finding. TO: an error at the key, such as `page 'P'.regions[0].components[1] (row-table) · rowActions[0] confirmText` (`… successMessage.zh-CN` for one value of a locale map). Both commands fail, and publishing the page answers `422 INVALID_METADATA`.
- **What is judged.** `confirmText` on an entry of `type: 'url'` or `'api'`, and `successMessage` on one of `type: 'api'`. An `object_action` entry holds neither text.
- **What each may name.** `confirmText`: `record`, the clicked row, and `params`, the entry's `values`, when it declares `values`. `successMessage`: `result`, the endpoint's answer, and `record`.
- **What is refused.**
  - A hole over any other root: `{{ user.name }}` in either; `{{ result.id }}` in a `confirmText`; `{{ params.reason }}` in a `successMessage`, or in a `confirmText` whose entry declares no `values` (what the person types in the entry's `params` inputs does not exist yet when the question shows).
  - A `${…}` token or a single-brace `{x}` token. This includes `${record.name}` in the `confirmText` of an `api` entry with `params` inputs, which the console still fills today: write `{{ record.name }}`.
  - A hole holding logic (`{{ record.count * 2 }}`) or an unknown formatter.
  - A blank text, or a blank value of a locale map.

Fix: name a value the text can read (`Remove ${record.name}?` becomes `Remove {{ record.name }}?`), reword the sentence without the hole, or remove a blank key.

A stored page keeps loading and is judged at its next publish. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` turns the refusal of a publish into a logged write, as for every rule of that gate. `@objectstack/spec` changes no schema: it carries the upgrade note `row-table-row-action-copy-templates-refused`, which `os migrate meta --from 18` lists.
