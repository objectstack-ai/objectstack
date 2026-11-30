---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/types': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-list': minor
'@object-ui/plugin-view': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

feat(spec)!: actions that act on many records are placed at `selection`; the object's `actionLayout.selection` orders the selection bar, and a list view's `bulkActions` is retired

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered view-bulk-actions-to-action-selection -->

**BREAKING** for metadata that lists bulk actions on a list view:

- **`view.list.bulkActions` / `object.listViews.*.bulkActions` is refused at parse** (and authoring it is a `tsc` error). FROM `list: { bulkActions: ['mark_done', 'recalc'] }` TO `locations: [..., 'selection']` on the actions `mark_done` and `recalc`; when the order the lists gave is not the default (by `order`, then declaration order), also `actionLayout: { selection: { pinned: [...], more: [...] } }` on the object. Fix: run `os migrate meta --from 18` to list the edits; `--write` applies the ones it can prove (strip the key, add `'selection'`, write the arm), and hands back as a TODO an object whose lists name `delete`, disagree on order, or need an arm on an object the stack does not declare.
- **Multi-select now shows the same actions on every grid view of an object**: every action placed at `selection`, in the arm's order, with a view's own `bulkActionDefs` first (an authored def claims its name). A view that listed none of them now draws them too. The built-in Delete keeps its place wherever the object allows a delete; `actionLayout.selection.pinned: []` moves it, and every other action, into the bar's 「More」.
- **`@object-ui/types` `ListViewSchema.bulkActions` is `never`**, and the `list-view` block's `bulkActions` input is removed. The `object-grid` block's own `bulkActions` / `batchActions` props are unchanged.
- **A `record:quick_actions` bar's own `location` does not take `selection`.** The bar accepts the same set as before this change (`record_page`, `record_row`, `record_related`, `record_section`, `list`); `location: 'selection'` is refused at parse with a prescription naming those single places, because the selection bar belongs to the grid. Studio's location dropdown and the published SDUI manifest offer the same set.
- **`action-dispatch-contract-mismatch`** now judges an action placed at `selection` (one dispatch per selected record) against its declared `execution`; an action placed at `selection` that declares `execution: 'aggregate'` is refused, with the fix "move it from `selection` to an aggregate `bulkActionDefs` entry".

The retirement kit: the tombstone's prescription (parse and `tsc`), the protocol-19 conversion `view-bulk-actions-to-action-selection`, the `RETIRED_KEYS_BY_MAJOR` entries `ui/ListView:bulkActions` and `ui/ObjectListView:bulkActions`, and the semantic entry `view-bulk-actions-declared-on-the-action`. A stored `view` row arrives without its object's actions, so the conversion leaves it as stored and reports a TODO; sources and package artifacts that carry the actions beside the views are rewritten.
