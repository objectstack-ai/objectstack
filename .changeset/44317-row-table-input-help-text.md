---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

feat(lint)!: `objectstack validate`, `compile` and the publish of a page refuse a `row-table` row action whose input `helpText` names a value it cannot show

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-ui/rules/actions.md` already teaches that a param's `helpText` reads `record`

<!-- adr-0087: not-required (already-registered row-table-row-action-copy-templates-refused) that entry registers the copy of a `row-table` row action, `confirmText` and `successMessage`, as judged for the values it can show; this change puts the `helpText` of an `api` entry's inputs under the same rule and edits the entry's surface, replacement and acceptance criteria to name it -->

**BREAKING** narrowing of `objectstack validate`, `compile` and the publish of a page. The console fills the `helpText` of each input a `row-table` block's `api` row action collects (`properties.rowActions[].params[]`) as a `{{ }}` template, but no check read it. A page could be published with a hole over a value the console does not have, and the person filling in the dialog read a hint with a blank in it. The same text on an object's action was already refused.

- FROM: the page passed with no finding. TO: an error at the input, such as `page 'P'.regions[0].components[1] (row-table) · rowActions[0] params[0].helpText` (`….helpText.zh-CN` for one value of a locale map). Both commands fail, and publishing the page answers `422 INVALID_METADATA`.
- **What it may name.** `record`, the clicked row, and `params`, the entry's `values`, when it declares `values`: the roots the entry's `confirmText` reads.
- **What is refused.**
  - A hole over any other root: `{{ user.name }}`, `{{ result.id }}`, or `{{ params.reason }}` for what the person types in an input.
  - A `${…}` token or a single-brace `{x}` token. This includes `${record.name}` in a text with no `{{ }}` hole, which the console still fills today: write `{{ record.name }}`.
  - A hole holding logic (`{{ record.count * 2 }}`) or an unknown formatter.
  - A blank text, or a blank value of a locale map.

Fix: name a value the text can read (`Why drop ${record.name}?` becomes `Why drop {{ record.name }}?`), reword the hint without the hole, or remove a blank key.

A stored page keeps loading and is judged at its next publish. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` turns the refusal of a publish into a logged write, as for every rule of that gate. `@objectstack/spec` changes no schema: the upgrade note `row-table-row-action-copy-templates-refused` now names `helpText` too.
