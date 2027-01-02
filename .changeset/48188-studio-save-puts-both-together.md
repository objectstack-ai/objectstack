---
'@objectstack/metadata-core': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): a Save keeps what went live since the editor was opened, and asks only where both changed the same place

Clause-②: yes (widening)
Metadata-protocol: none

- **Studio's editors** of an object, a flow, a hook, the sharing defaults, a page, a view, an app, a dataset, an action and the like, the editor of public forms, and the pages whose drafts are published later: permission sets, positions, translations and email templates. When the item changed on the server since it was opened, by `os sync`, `os push` or another person, a Save puts the two together by the rules that the commands merge by, and a message says what came in. Before, the object editor asked to confirm "Field removed" for a field that an AI agent had just added, and most others asked whether to overwrite the item or to load it again.
- **The design mode of an app** does the same for a dashboard, a report, a shared list view, and an object's fields, header buttons, tabs, groups and highlights. Before, the Save was refused and the change had to be made again. An installed app's customization is refused as before.
- **Where both changed the same place**, a dialog lists each one with both values and asks which side counts; everything else of both sides is kept either way. Nothing is stored before the answer: going on with editing, or closing the page, leaves no draft behind. Such a draft used to stop `os push`.
- **In an app installed as an editable copy**, which also stores each name as a translation, the translation is saved with the name that the person settles on.
- **Where the two contradict each other**, such as a field that one side removed and the other uses, the server refuses the Save as it refuses any such item, and a message says what came in with it.
- An item whose draft is waiting to be published is saved as before.
- New exports of `@objectstack/metadata-core`: `mergeValues`, `sameValue`, `valueText`, `isOrderedMap`, `ORDERED_MAPS` and the type `Side`, which `@objectstack/cli` had for itself.
