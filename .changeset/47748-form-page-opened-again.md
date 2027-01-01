---
'@object-ui/console': patch
---

fix(console): a finished form page opens an empty form when it is opened again

Clause-②: no
Metadata-protocol: none

- After a save that ended in "Thank you!" or "Redirecting…", choosing the same form again from the app's menu, a link or the command palette kept showing that message. An empty form is now drawn, with the values the link fills in, so several records can be entered one after another.
- The same entry in the menu that slides in on a phone does this too.
- A form not yet submitted keeps what was typed when its entry is chosen again.
