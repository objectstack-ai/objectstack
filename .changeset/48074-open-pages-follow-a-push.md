---
'@objectstack/metadata': patch
'@object-ui/react': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(console): on a development server, an open page shows what `os sync` or `os push` published, without a reload

Clause-②: yes (widening)
Metadata-protocol: none

- **On a server in development** (`os dev`), a page that is open in a browser takes up what was published, by `os sync`, `os push`, Studio in another tab or an API call, and what `os dev` rebuilt from the source files: the menu, lists, records, forms, pages, dashboards and reports of the app, and the editors of Studio. It reads again in place, in about half a second. Input that is not saved stays, and a form or an editor that holds some takes the change up once it is saved or taken back.
- **On every server**, an open list shows a new column and an empty form a new field as soon as they are published in the same tab, by the assistant beside the page for example. They used to wait until the page was opened again.
- The Console that `os dev` serves listens to the server's stream, `/api/v1/dev/metadata-events`. Before, only a Console under Vite did, and it reloaded the whole page. A hidden tab closes its stream and reads what it missed when it is shown, and so does a tab whose server restarted. In production there is no stream, and nothing is sent or listened to.
- The stream announces published items with a `reload` event whose `reason` is `published`, and each of its events carries a `revision` that moves with every announcement.
- New exports: `notifyDefinitionsChanged`, `useDefinitionsRevision` and `keepSameDefinition` from `@object-ui/react`, and `emitMetadataRefresh` from `@object-ui/app-shell`. `useSettledSchema` reads its definition again when definitions changed.
