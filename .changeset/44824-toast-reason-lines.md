---
'@object-ui/app-shell': patch
---

fix(app-shell): a toast shows a refusal's reasons one per line

Clause-②: no
Metadata-protocol: none

An action that refuses with several `reasons` answers them one sentence per line. Its dialog kept the lines, but an action without a dialog shows the refusal as a toast, and the toast ran all the sentences together in one paragraph. The toast now keeps the line breaks: each reason stands on its own line and the code's `message` on a line after them.

The icon of a toast with several lines now stands by the first line instead of the middle one. A toast of one line looks as before.
