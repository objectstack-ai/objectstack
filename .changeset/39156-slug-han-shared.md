---
'@object-ui/react': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@objectstack/spec': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-webhooks': patch
---

feat: record create forms suggest an API name from the display name — `suggestFrom` is honoured by the form renderer, and Setup's queues, assignment rules, sharing rules and webhooks declare it

Clause-②: yes (ruling 7865388791: new public exports of `@object-ui/react`; the `suggestFrom` describe changes) — contract L2 owed via the seat at the final green head
Metadata-protocol: none

- **The form renderer honours `suggestFrom` (`@object-ui/components`).** On a record create form, a field that declares `suggestFrom: { field: 'label', transform: 'slugify' }` takes the slug of its source field as the person types it (`After Sales` → `after_sales`; a Chinese source through its pinyin, `维修中心` → `weixiu_zhongxin`), written as an ordinary edit of the record. It stops at the person's first edit of that field, clearing it included; a value the form opened with is kept; an edit form never suggests. It works in every placement and layout the renderer draws: a page, a dialog or a drawer; a simple, tabbed or wizard layout, where the source may be answered on an earlier step. A board (kanban) quick-add, a calendar quick create and a line-item row create a record without that form and suggest nothing.
- **Setup adopts it (`@objectstack/plugin-sharing`, `@objectstack/plugin-webhooks`).** The `name` of `sys_queue`, `sys_assignment_rule`, `sys_sharing_rule` and `sys_webhook` declares `suggestFrom` from its `label`, so an administrator creating one no longer types the machine name by hand.
- **`@objectstack/spec`:** the `suggestFrom` description now names the create surfaces that honour it and the three that do not; nothing an author writes changes. Its liveness verdict is `live`.
- **New on `@object-ui/react`:** `slugify` (a label as a snake_case identifier), `romanizeHan` (each Chinese word of a text as its toneless pinyin, once the dictionary has loaded), `romanizerPending`, `loadHanRomanizer`, `useHanRomanizer` and `useWhenRomanizerLands`. `pinyin-pro` is now a dependency of `@object-ui/react`; its dictionary still loads as its own lazy chunk on the first Chinese name, never on the first page load.
- **`@object-ui/app-shell`:** `views/metadata-admin/romanizeHan.ts` and `createDerive.ts`'s `slugify` re-export the `@object-ui/react` functions, so Studio's create doors derive exactly as before. `pinyin-pro` moves to app-shell's dev dependencies (one test mocks it).
