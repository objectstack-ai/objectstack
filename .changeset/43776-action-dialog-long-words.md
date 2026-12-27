---
'@object-ui/app-shell': patch
---

fix(app-shell): a long word in an action dialog no longer pushes its field over the next one

In an action's dialog, a word longer than its line, such as an address in a help text, made its field wider than its column. In Setup's Register SAML Provider, the lower fields ran over each other on a desktop and past the dialog's edge on a phone. Such a word now breaks inside its own field, whether it stands in a label, a help text or the dialog's title and description.

Clause-②: no
Metadata-protocol: none
