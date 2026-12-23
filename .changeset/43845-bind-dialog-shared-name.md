---
'@object-ui/app-shell': patch
---

fix(studio): the dialog that binds an agent's account says when the account is shared by two agents of one name

Clause-②: no
Metadata-protocol: none

When two app packages each hold an agent of the same name, both agents use the same AI service account. The Background tab says so, but the dialog that opens from its Bind account button covered that notice, and hid it from a screen reader, at the moment the administrator picks the account.

The dialog now shows the same notice just above its buttons, and a screen reader reads it when the dialog opens. For an agent whose name only one package holds, there is no notice.

The dialog also never grows taller than the window: on a small screen the list of accounts gets shorter and scrolls, so the Bind button stays on screen.
