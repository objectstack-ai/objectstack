---
'@objectstack/spec': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

**BREAKING** (unreleased protocol 19 only): a `record:quick_actions` bar's own `location` no longer accepts `record`.

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

On an action, `record` says what the action acts on: one record, drawn on the record page and on each list row. A bar sits in one place and draws that place's actions, so a two-place word is no answer to "which place is this bar". A bar at `location: 'record'` matched only the actions that declare `record` literally, left out every `record_page` action and skipped the ⋯ fold a bar at `record_page` applies: an empty or wrong bar, with no message.

- `@objectstack/spec`: `RecordQuickActionsProps.location` is `RecordQuickActionsLocationSchema`, every action location except `record`. `location: 'record'` on the bar is refused at parse with a prescription that names `record_page`. A retired word on the bar (`record_header`, `list_item`, `list_toolbar`, `record_more`, `global_nav`) gets a prescription written for a bar, naming the one place to write and never offering `record`. The protocol-19 upgrade step `action-locations-page-parts-retired` now says that a bar's own `location` takes one place only. New exports: `RecordQuickActionsLocationSchema` and its type `RecordQuickActionsLocation`. `record` on an action's own `locations` is unchanged, and so are `action:group` and `action:bar`.
- `@object-ui/plugin-detail`: the bar's registration publishes the same set as its `location` enum, so `sdui.manifest.json` and JSX page validation no longer offer `record` on the bar.
- Studio (`@object-ui/app-shell`): the bar's location dropdown is typed against `RecordQuickActionsLocation`, so it offers exactly the set the spec accepts. The `record` option is gone.
- `@object-ui/i18n`: the option's labels (`Record · page and rows`, 「记录 · 页面与行」) are removed from both catalogues.

Migration — only a bar written against a 19.0.0 prerelease can carry the word; no protocol-18 source can, and the `action-locations-acted-on` conversion never writes it on a bar (it maps a bar's `record_header` to `record_page`, and leaves a bar at `record_more` as stored with a TODO):

| Wrote | Write instead |
|---|---|
| `{ type: 'record:quick_actions', properties: { location: 'record' } }` on a record page | `location: 'record_page'`, or leave the key out (it is the bar's default). The bar draws the record page's actions, the ones placed at `record` included. |
| the same bar meant for the list rows | `location: 'record_row'` |

<!-- adr-0087: not-required (already-registered action-locations-acted-on, action-locations-page-parts-retired) The word became legal on the bar only inside unreleased protocol 19, by the change these two entries register, and this change extends the semantic entry's surface: action-locations-page-parts-retired now says a record:quick_actions bar's own location takes one place only and that record there is refused at parse, naming record_page. The conversion never writes record on a bar: it maps a bar's record_header to record_page, list_item to record_row and list_toolbar to list, and leaves a bar at record_more as stored with a TODO, so no 18-to-19 upgrade ends on the refused value. -->
