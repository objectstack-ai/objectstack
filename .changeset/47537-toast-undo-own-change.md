---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/react': patch
---

fix(console): the Undo of an action's toast undoes that action's change, and a refused undo says why

Clause-②: yes
Metadata-protocol: none

- The Undo button of an action's toast undoes the change that toast is about. It used to undo the newest undoable change, which could be on another record. When the change is already undone, the toast closes. When a newer change of the same record is not undone, nothing is written and the existing "changed after that action" message is shown. Ctrl+Z picks the same change as before.
- An undo or redo that fails for another reason than a conflict, such as a missing permission, now shows "Action failed" with the server's reason. It used to show nothing.
- New optional members, for hosts that raise their own toasts: `undo.operation` in the options a `ToastHandler` is given; `undoOperation` in what `useGlobalUndo` returns, and its option `onError`; `findUndo`, `hasNewerUndo` and `takeUndo` on `UndoManager`. A host that uses none of them behaves as before.
- The example of a Format rule in Studio is `^[A-Z]{2}\d{4}$`. It had a doubled backslash, and a rule typed as shown refused every valid code.
- The view name above a list is no longer cut at the bottom in fonts with longer tails, such as Arial.
