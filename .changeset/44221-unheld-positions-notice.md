---
'@object-ui/app-shell': minor
---

feat(app-shell): an app whose positions nobody holds says so to an administrator, who assigns them there

Clause-②: no
Metadata-protocol: none

An installed app's positions start with no holders, so its actions answered 403 to everyone, the first administrator included, until somebody found the positions in Setup. Now, when a person who may assign positions opens the app, a line above the page says how many of its positions nobody holds. **Assign** lists them: **Assign to me** gives the person the position, **Choose people** opens the add dialog of the position's Members tab. Each assignment is an ordinary write as the signed-in user, judged, stamped and audited as one made in Setup. Nothing is assigned without the click.

The line is not shown to anyone else, nor when every position has a holder. **Don't show again** puts it away for that person, organization and app in that browser, until an upgrade adds a position nobody holds. A position that gives its holder nothing in force, such as one whose permission sets are all switched off, is not listed. After a person assigns a position to themselves the page reloads when the dialog closes; a page that may hold something unsaved, such as a form being filled in, is not reloaded, and the dialog offers a Reload button instead.
