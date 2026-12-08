---
'@object-ui/console': patch
---

fix(console): on a phone, opening the environment lands on the workbench home, not its menu list

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens an environment on a phone (below 768 px) and lands on the workbench, such as a new person on their first sign-in.

- **Before.** The workbench's app root on a phone draws the app's menu list (Home, Approvals, Tasks, Notes; objectstack#35881), so the first screen was that list, while a desktop opened on the workbench home (greeting, ask AI, awaiting approval, tasks, notifications).
- **Now.** On a phone the landing goes on to the workbench home, the same screen a desktop opens on. 「‹」 on the home still opens the menu list.
- **Unchanged.** Desktop widths. Every other app the landing chooses (the declared default, a `default_on` app, the last app, the first product app) still opens on its menu page on a phone. A workbench served with no home entry (an administrator removed it) opens on its menu as before.
