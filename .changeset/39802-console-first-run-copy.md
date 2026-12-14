---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): first-run copy and accessibility on Installed Apps, the marketplace and settings

Clause-②: yes (widening)
Metadata-protocol: none

An administrator's first run through Setup met developer words and a few small defects. This change fixes these:

- **Installed Apps** is now the page title, matching the menu. It replaces "Packages", and the description and search say "apps".
- The **uninstall confirm** names the app ("HotCRM") instead of its package id, and its Uninstall button is drawn as destructive.
- A **marketplace card** is now a real link. It opens in a new tab on a middle or modified click and takes keyboard focus as a link. Before, it was a `div` with a click handler.
- The **install confirm** names a suggested permission set by its label instead of its machine name (`crm_user`). Once the runtime has said which language the samples load in, it counts the samples for that language, using the seed loader's rule. Before, it said only "depends on the language used at install".
- The **"installed without a compatibility check" notice** names the app and says it in plain words, with no `engines.protocol` or protocol version. The install note's object list names each object by its label instead of `sys_activity`.
- The **toast close button** is announced in the reader's language ("关闭通知" / "Close notification"), not sonner's English "Close toast".
- The settings page's **unsaved-changes bar** sticks to the bottom of the settings pane instead of spanning the viewport, so it no longer covers the sidebar's account footer.
