---
'@objectstack/spec': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

**BREAKING** (unreleased protocol 19 only): a `record:quick_actions` bar's own `location` no longer accepts `record`.

Clause-②: no (narrowing)
Metadata-protocol: narrowed

On an action, `record` says what the action acts on: one record, drawn on the record page and on each list row. A bar sits in one place and draws that place's actions, so a two-place word is no answer to "which place is this bar". A bar at `location: 'record'` matched only the actions that declare `record` literally, left out every `record_page` action and skipped the ⋯ fold a bar at `record_page` applies: an empty or wrong bar, with no message.

- `@objectstack/spec`: `RecordQuickActionsProps.location` is `RecordQuickActionsLocationSchema`, every action location except `record`. `location: 'record'` on the bar is refused at parse with a prescription that names `record_page`. The retired page-part words keep their own prescriptions. New exports: `RecordQuickActionsLocationSchema` and its type `RecordQuickActionsLocation`. `record` on an action's own `locations` is unchanged, and so are `action:group` and `action:bar`.
- `@object-ui/plugin-detail`: the bar's registration publishes the same set as its `location` enum, so `sdui.manifest.json` and JSX page validation no longer offer `record` on the bar.
- Studio (`@object-ui/app-shell`): the bar's location dropdown is typed against `RecordQuickActionsLocation`, so it offers exactly the set the spec accepts. The `record` option is gone.
- `@object-ui/i18n`: the option's labels (`Record · page and rows`, 「记录 · 页面与行」) are removed from both catalogues.

Migration — only a bar written against a 19.0.0 prerelease can carry the word; no protocol-18 source can, and the `action-locations-acted-on` conversion never writes it on a bar (it maps a bar's `record_header` to `record_page`):

| Wrote | Write instead |
|---|---|
| `{ type: 'record:quick_actions', properties: { location: 'record' } }` on a record page | `location: 'record_page'`, or leave the key out (it is the bar's default). The bar draws the record page's actions, the ones placed at `record` included. |
| the same bar meant for the list rows | `location: 'record_row'` |

<!-- adr-0087: not-required (already-registered action-locations-acted-on, action-locations-page-parts-retired) The word became legal on the bar only inside unreleased protocol 19, by the change these two entries register. Their conversion maps every protocol-18 bar location to a single place (record_header to record_page, list_item to record_row, list_toolbar to list) and never writes record on a bar, so the 18-to-19 upgrade path these entries describe already ends on a value this narrowing accepts; nothing an upgrading author holds is refused. -->
