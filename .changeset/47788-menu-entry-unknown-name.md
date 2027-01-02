---
'@object-ui/layout': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): a menu entry whose condition names a value that does not exist no longer opens every record

Clause-②: yes
Metadata-protocol: none

**A menu entry that used to open the whole list without saying so can now be greyed.** When the `filters`, `recordId` or `params` of an entry name something that does not exist, such as `{today}` or a misspelt selector, the console dropped that condition and opened every record. The entry is now greyed and says which name is wrong: in its tooltip and to a screen reader on a desktop, in a line under the entry on a phone. ⌘K, the search page, an app's landing and Favorites leave it out until the entry is corrected; a star on it is kept.

To correct an entry, use `{current_user_id}`, `{current_org_id}`, the id of a selector the app declares in `contextSelectors`, or a plain value. `{today}` is not supported in a menu entry; put a date condition in a saved view and name it in `viewName`.

Nothing changes for a declared selector that has no value yet, or while the session is still being read: the condition is left out, as before.

For a host that renders `NavigationRenderer` or calls `resolveHref` itself: `NavTemplateContext` takes an optional `contextSelectorIds`, the ids of every selector the app declares. With it, `resolveHref` answers `{ href: '#', unknownName }` for such an entry, and `NavigationRenderer` takes an optional `describeUnknownName` for the sentence. Without it nothing changes.
