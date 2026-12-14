---
'@object-ui/app-shell': patch
---

fix(studio): a metadata form row declared as one-line text stays a one-line input however long its value

Clause-②: no
Metadata-protocol: none

In Studio's metadata forms, a text row turned into a multi-line box as soon as its value passed 80 characters, even when the form declares it as one-line text (`type: 'text'`, `'email'`, `'url'` and the other types that resolve to the text input, or `widget: 'text'`). An administrator could then type line breaks into a value that must stay on one line, such as an object label, a flow's success message or an action's new-tab path. Such a row now stays a one-line input at any length. If its saved value already holds a line break, it still opens as a multi-line box, so editing it cannot silently drop the break.

A row that declares nothing keeps today's behaviour: a value over 80 characters opens a multi-line box. Rows declared as a textarea are unchanged.
