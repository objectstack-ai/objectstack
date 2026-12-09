---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(app-shell): a phone's app list is one flat list in the desktop switcher's order, and the phone workbench home shows your apps as a grid under the greeting

Clause-②: no
Metadata-protocol: none

Who sees it: everyone on a phone (below 768 px); on a desktop, the sidebar's app menu moves Setup to the end of its list.

- **App list.** The list the top-left app pill opens (and a phone's `/home`) no longer splits into 「Current app」 and 「Other apps」. It is one list in the same order as the desktop app menu: the workbench first when you are offered it, your other apps in their order, Setup last. The app you are in keeps its place and is checked and highlighted there, so a row is always in the same spot whichever app you came from. Search still narrows the list.
- **Desktop app menu.** The app menu at the top of the sidebar lists Setup last too, instead of wherever the server listed it, so the desktop menu and the phone list are one order. The top bar's app dropdown already showed Setup as its 「Settings」 row below the apps; it is unchanged.
- **Workbench home.** Right under the greeting, the phone now shows the same apps as the desktop's app row, in the same order, as a grid of four columns and two rows: up to seven apps, then 「All apps」 in the last cell. The ask-AI box and the rest of the page follow it. From 768 px up nothing changes: the apps stay one row under the ask-AI box.
